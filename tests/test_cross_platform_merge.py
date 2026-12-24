#!/usr/bin/env python3
"""Regression coverage for the unified Windows/Mint resident-memory contracts.

All stores and configuration homes are isolated; this test never touches real user data.
"""
from __future__ import annotations

import builtins
import collections
import json
import os
import sys
import tempfile
import threading
import types
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
for path in (ROOT / 'core', ROOT / 'adapters' / 'hermes', ROOT / 'tests'):
    sys.path.insert(0, str(path))

import _host_stub
_host_stub.install()
from eventmem import settings as hermes_settings
from eventmem.provider import EventMemProvider
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon
from eventmem_core.front_memory import FrontConflict, FrontMemory, PreferencesOverBudget
from eventmem_core.settings import CoreSettings


class FakeStore:
    def __init__(self, rows=()):
        self.rows = list(rows)
        self.listed_archived = []
        self.bindings = {}
        self.binding_writes = []

    def list_projects(self, *, include_archived=False):
        self.listed_archived.append(include_archived)
        return self.rows

    def get_project(self, name):
        return next((r for r in self.rows if isinstance(r, dict) and r.get('name') == name), None)

    def add_project(self, name):
        self.rows.append({'name': name, 'id': len(self.rows) + 1})
        return len(self.rows)

    def get_session_project(self, session):
        name = self.bindings.get(session, '')
        return {'project': name} if name else None

    def set_session_project(self, session, project):
        self.binding_writes.append((session, project))
        self.bindings[session] = project


class MergeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='eventmem-platform-merge-')
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.front = self.home / 'front'
        self.settings = CoreSettings(db_path=':memory:', front_memory_root=str(self.front))
        self.store = FakeStore([
            {'name': 'active', 'id': 1, 'status': 'active'},
            {'name': 'bad/name', 'id': 2, 'status': 'active'},
            {'name': 'archived', 'id': 3, 'status': 'archived'},
            {'name': '', 'id': 4}, None,
        ])
        self.language = patch.dict(os.environ, {'EVENTMEM_LANG': 'zh'})
        self.language.start()
        self.addCleanup(self.language.stop)

    def make_mem(self):
        return EventMem(self.settings, store=self.store)

    def test_initial_backfill_includes_archived_preserves_existing_and_skips_bad_name(self):
        active = self.front / 'projects' / 'active'
        active.mkdir(parents=True)
        (active / 'summary.md').write_bytes(b'keep exact\r\n')
        mem = self.make_mem()
        self.assertEqual(self.store.listed_archived, [True])
        self.assertEqual((active / 'summary.md').read_bytes(), b'keep exact\r\n')
        self.assertEqual((active / 'context.md').read_bytes(), b'')
        archived = self.front / 'projects' / 'archived'
        self.assertEqual((archived / 'summary.md').read_bytes(), b'')
        self.assertEqual((archived / 'context.md').read_bytes(), b'')
        self.assertFalse((self.front / 'projects' / 'bad').exists())
        mem._ensure_front_projects()
        self.assertEqual((active / 'summary.md').read_bytes(), b'keep exact\r\n')

    def test_backfill_list_failure_and_disabled_front_are_nonfatal(self):
        with patch.object(self.store, 'list_projects', side_effect=RuntimeError('database unavailable')):
            self.assertIsInstance(self.make_mem(), EventMem)
        with patch.object(self.store, 'list_projects', side_effect=AssertionError('must not list')):
            mem = EventMem(replace(self.settings, front_memory_root=''), store=self.store)
            self.assertFalse(mem.front.enabled)

    def test_new_project_succeeds_even_when_optional_files_fail(self):
        mem = self.make_mem()
        with patch.object(mem.front, 'ensure_project', side_effect=RuntimeError('front unavailable')):
            result = mem.add_project('new')
        self.assertFalse(result['existed'])
        self.assertIsNotNone(self.store.get_project('new'))

    def test_facade_combines_dynamic_policy_suggested_and_expected(self):
        mem = self.make_mem()
        mem.front.write_user('0123456789')
        mem.front.write_summary('active', 'Summary')
        mem.front.write_context('active', 'abcdefghij' * 10)
        short = replace(self.settings.recall, user_preferences_chars=5, project_context_chars=12)
        self.assertIn('01234', mem.front_system_prompt(policy=short))
        self.assertNotIn('012345', mem.front_system_prompt(policy=short))
        candidate = mem.front_project_context('active', suggested=True, policy=short)
        self.assertIn('本轮候选项目', candidate)
        self.assertIn('Summary', candidate)
        self.assertNotIn('abcdefghij' * 2, candidate)
        bound = mem.front_project_context('active', policy=short)
        self.assertIn('当前项目', bound)
        old = mem.front.read_user_raw()
        with self.assertRaises(PreferencesOverBudget):
            mem.update_front('user-preferences', content='123456', expected=old, policy=short)
        self.assertEqual(mem.front.read_user_raw(), old)
        mem.update_front('user-preferences', content='12345', expected=old, policy=short)
        self.assertEqual(mem.front.read_user_raw(), '12345')
        with self.assertRaises(FrontConflict):
            mem.update_front('user-preferences', content='other', expected=old, policy=short)
        self.assertEqual(mem.front.read_user_raw(), '12345')
        old_context = mem.front.read_context_raw('active')
        mem.update_front('project-context', project='active', content='new context',
                         expected=old_context, policy=short)
        with self.assertRaises(FrontConflict):
            mem.update_front('project-context', project='active', content='overwrite',
                             expected=old_context, policy=short)
        self.assertEqual(mem.front.read_context_raw('active'), 'new context')

    def test_optional_read_failures_do_not_abort_recall_or_system_prompt(self):
        mem = self.make_mem()
        with patch.object(FrontMemory, 'system_prompt_block', side_effect=RuntimeError('broken')):
            self.assertEqual(mem.front_system_prompt(), '')
            self.assertEqual(mem.front_system_prompt(policy=self.settings.recall), '')
            provider = EventMemProvider()
            provider._settings = self.settings
            self.assertEqual(provider.system_prompt_block(), '')
        with patch.object(FrontMemory, 'project_context', side_effect=RuntimeError('broken')):
            self.assertEqual(mem.front_project_context('active'), '')
            self.assertEqual(mem.front_project_context('active', policy=self.settings.recall), '')

    def make_recall(self):
        mem = self.make_mem()
        mem.front.write_summary('active', 'Bound summary')
        mem.front.write_summary('archived', 'Candidate summary')
        mem.query_vector = lambda _query: None
        mem.recall = lambda *_args, **_kwargs: 'event #42'
        def hint(_query, *, qvec, selected, policy, state=None):
            selected.append('archived')
            return 'candidate hint'
        mem.project_hint = hint
        mem.new_recall_state = lambda: object()
        daemon = object.__new__(Daemon)
        daemon.settings = self.settings
        daemon._mem_lock = threading.RLock()
        daemon._recall_states = collections.OrderedDict()
        daemon.mem = lambda: mem
        return daemon, mem

    def test_daemon_candidate_not_bound_and_bound_project_takes_priority(self):
        daemon, mem = self.make_recall()
        status, candidate = daemon.mem_recall({'query': 'probe', 'session': 'unbound'})
        self.assertEqual(status, 200)
        self.assertEqual(candidate['context_project'], 'archived')
        self.assertFalse(candidate['context_bound'])
        self.assertIn('本轮候选项目', candidate['project_context'])
        self.assertEqual(self.store.binding_writes, [])
        self.assertEqual(mem.session_project('unbound'), '')
        self.store.bindings['bound'] = 'active'
        status, bound = daemon.mem_recall({'query': 'probe', 'session': 'bound'})
        self.assertEqual(status, 200)
        self.assertEqual(bound['context_project'], 'active')
        self.assertTrue(bound['context_bound'])
        self.assertIn('当前项目', bound['project_context'])
        self.assertNotIn('本轮候选项目', bound['project_context'])
        self.assertEqual(self.store.binding_writes, [])
        _, stateless = daemon.mem_recall({'query': 'probe'})
        self.assertTrue(stateless['stateless'])
        self.assertFalse(stateless['context_bound'])
        self.assertEqual(stateless['context_project'], 'archived')

    def test_daemon_exposes_selection_even_when_optional_project_read_fails(self):
        daemon, _mem = self.make_recall()
        with patch.object(FrontMemory, 'project_context', side_effect=RuntimeError('broken')):
            status, result = daemon.mem_recall({'query': 'probe', 'session': 'unbound'})
        self.assertEqual(status, 200)
        self.assertEqual(result['block'], 'event #42')
        self.assertEqual(result['hint'], 'candidate hint')
        self.assertEqual(result['project_context'], '')
        self.assertEqual(result['context_project'], 'archived')
        self.assertFalse(result['context_bound'])

    def test_provider_prefetch_retains_recall_when_optional_context_raises(self):
        _daemon, mem = self.make_recall()
        provider = EventMemProvider()
        provider._settings = self.settings
        provider._core = mem
        provider._session_id = 'probe-session'
        with patch.object(FrontMemory, 'project_context', side_effect=RuntimeError('broken')):
            result = provider.prefetch('probe')
        self.assertIn('event #42', result)
        self.assertIn('candidate hint', result)
        self.assertEqual(self.store.binding_writes, [])


class YamlCompatibilityTests(unittest.TestCase):
    def test_bootstrap_loads_real_yaml_and_round_trips_settings(self):
        # Capture a real PyYAML first, then emulate a standalone launcher whose sys.path
        # only makes it visible after importing hermes_bootstrap.
        import yaml as real_yaml
        available = False
        imports = []
        original_import = builtins.__import__
        def isolated_import(name, *args, **kwargs):
            nonlocal available
            if name == 'hermes_yaml':
                raise ImportError('host wrapper unavailable')
            if name == 'hermes_bootstrap':
                imports.append(name)
                available = True
                return types.ModuleType('hermes_bootstrap')
            if name == 'yaml':
                if not available:
                    raise ImportError('site packages not bootstrapped')
                return real_yaml
            return original_import(name, *args, **kwargs)
        with tempfile.TemporaryDirectory(prefix='eventmem-yaml-bootstrap-') as home:
            config = Path(home) / 'config.yaml'
            config.write_text('plugins:\n  entries:\n    eventmem:\n      settings:\n'
                              '        recall:\n          budget_tokens: 777\n', encoding='utf-8')
            with patch('builtins.__import__', side_effect=isolated_import):
                self.assertEqual(hermes_settings.build(home).recall.budget_tokens, 777)
                fs = hermes_settings.FileStore(home)
                fs.write({'recall': {'budget_tokens': 901, 'project_context_chars': 2222}})
                self.assertEqual(fs.read()['recall']['budget_tokens'], 901)
                # Host plugin config wins over settings.yaml, by the existing contract.
                self.assertEqual(hermes_settings.build(home).recall.budget_tokens, 777)
                reread = hermes_settings.build(home, section={})
                self.assertEqual(reread.recall.budget_tokens, 901)
                self.assertEqual(reread.recall.project_context_chars, 2222)
            self.assertTrue(imports, 'bootstrap was required and imported')

    def test_no_yaml_falls_back_without_fabricating_a_parser(self):
        original_import = builtins.__import__
        def isolated_import(name, *args, **kwargs):
            if name in {'hermes_yaml', 'yaml', 'hermes_bootstrap'}:
                raise ImportError(name)
            return original_import(name, *args, **kwargs)
        with patch('builtins.__import__', side_effect=isolated_import):
            self.assertIsNone(hermes_settings._yaml())


if __name__ == '__main__':
    unittest.main()
