"""Regression coverage for the EventMem Dreaming review (f179e33 fixes).

Run with the repository test suite or directly:
    python3 -m unittest tests.test_dreaming_review_regression -v

Only synthetic events, temporary databases and scripted completions are used; no real
memory database or paid model endpoint is touched. Test 20 skips when FastAPI is absent.
"""
import json
import shutil
import sqlite3
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root / 'core'), str(root / 'tests')]
import test_dreaming_m2 as fixture
from test_dreaming_m1 import tool_call
from eventmem_core.deep_dreaming import deep_engine, DreamConflictError
from eventmem_core.dreaming import DreamingError, DreamValidationError
from eventmem_core.daemon import Daemon
from eventmem_core.settings import DreamingPolicy


class DreamReview(unittest.TestCase):
    def setUp(self):
        self.h = fixture.DreamingM2Tests()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        self.mem, self.cfg = self.h.make_mem()
        self.mem.add_project('alpha')
        self.store = self.mem.store

    def inc(self, scope, intents, **kw):
        return self.mem.dreaming_engine(client=fixture.ScriptedClient([intents])).run_scope(scope, **kw)

    def seed(self, text='默认发布 A'):
        ids, claims = self.h.seed_claims(self.mem, 'alpha', [text])
        return ids[0], claims[0]['id']

    def new_fact(self, eid, text):
        return {'operation': 'ADD', 'file': 'context.md', 'section': 'facts',
                'text': text, 'evidence': [eid], 'reason': 'fixture'}

    def context(self):
        return self.mem.front.project_snapshot('alpha')['context']

    def action(self, cid, name, body):
        daemon = Daemon(self.cfg, dream_client=fixture.DeepFakeClient())
        with patch.object(daemon, 'mem', return_value=self.mem):
            return daemon.dream_route('POST', ['claims', cid, name], body)

    def transition(self):
        old, cid = self.seed('发布目标为 A')
        new = self.h.refine_claim(self.mem, 'alpha', self.store.dream_claim_get(cid),
                                  '发布目标为 B', '新版切换到 B 环境', 2000)
        self.assertIn('发布目标为 B', self.context())
        return old, new, cid

    def pref_change(self, instruction):
        self.mem.front.replace_user('- 默认用中文\n', '')
        self.mem.dreaming_engine().reconcile('*', 1000)
        cid = self.store.dream_claim_list(scope='*')[0]['id']
        eid = self.mem.add_event('决定', instruction, ts=2000, viewpoint='user')
        run = self.inc('*', [{'operation': 'SUPERSEDE', 'claim_id': cid, 'base_version': 1,
                              'text': '默认用英语', 'evidence': [eid], 'reason': '待确认替代'}])
        self.assertEqual(run['status'], 'ok', run)

    def test_01_forget_must_preserve_unrelated_manual_text(self):
        m, _ = self.h.make_mem(dreaming=DreamingPolicy(enabled=False),
                               db=self.h.root/'off.db', front=self.h.root/'manual')
        m.add_project('alpha')
        m.add_project('beta')
        eid = m.add_event('结果', 'SQLite', project='alpha')
        before = '- beta 的归档采用 SQLite。\n'
        m.front.replace_user('- 我喜欢 SQLite 教程。\n', '')
        m.front.replace_project('beta', context=before, expected_context='')
        # Existing manually entered claims are indexed before forgetting.
        m.dreaming_engine().reconcile('beta', 1000)
        m.dreaming_engine().reconcile('*', 1000)
        self.assertTrue(m.forget(eid))
        actual = (m.front.project_snapshot('beta')['context'], m.front.user_snapshot()['text'])
        self.assertEqual(actual, (before, '- 我喜欢 SQLite 教程。\n'))

    def test_02_forget_only_support_of_current_version(self):
        _, cid = self.seed('发布目标为 A')
        cur = self.store.dream_claim_get(cid)
        newer = self.mem.add_event('变更', '现在所有发布任务均切换到 B 环境', project='alpha')
        result = self.inc('alpha', [{'operation': 'SUPERSEDE', 'claim_id': cid,
                           'base_version': cur['version'], 'text': '发布目标为 B', 'evidence': [newer]}])
        self.assertEqual(result['status'], 'ok', result)
        self.assertTrue(self.mem.forget(newer))
        self.assertNotIn('发布目标为 B', self.mem.front.project_snapshot('alpha')['context'])

    def test_03_confirm_old_version_must_conflict(self):
        _, cid = self.seed()
        old = self.store.dream_claim_get(cid)
        self.h.refine_claim(self.mem, 'alpha', old, '现在发布 B', '新要求使用 B', 2000)
        d = Daemon(self.cfg, dream_client=fixture.DeepFakeClient())
        with patch.object(d, 'mem', return_value=self.mem):
            code, result = d.dream_route('POST', ['claims', cid, 'confirm'],
                {'version': old['version'], 'base_version': old['version']})
        now = self.store.dream_claim_get(cid)
        self.assertEqual((code, now['status'], now['text']), (409, 'pending', '现在发布 B'))

    def test_04_deep_verification_needs_evidence(self):
        _, cid = self.seed()
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [
            {'claim_id': cid, 'base_version': 1, 'status': 'confirmed'}], 'proposals': []}])
        deep_engine(self.mem, client=client).create_run({'current_project': 'alpha'})
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending')

    def test_05_verification_invalid_if_evidence_edited_during_generation(self):
        eid, cid = self.seed('发布目标为 A')
        def changed(messages, tools):
            self.store.update_event(eid, text='用户明确取消 A，目标应为 B')
            return {'verifications': [{'claim_id': cid, 'base_version': 1,
                    'status': 'confirmed', 'reason': '按修改前的事件', 'event_ids': [eid]}], 'proposals': []}
        deep_engine(self.mem, client=fixture.DeepFakeClient(stage_b=[changed])).create_run(
            {'current_project': 'alpha'})
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending')

    def test_06_deep_verified_baseline_used_on_restore(self):
        eid, cid = self.seed('A')
        def revise(i, text):
            self.h.refine_claim(self.mem, 'alpha', self.store.dream_claim_get(cid),
                                text, '决定使用 '+text, 2000+i)
        row = {'claim_id': cid, 'base_version': 1, 'reason': '确认 A', 'event_ids': [eid], 'status': 'confirmed'}
        deep_engine(self.mem, client=fixture.DeepFakeClient(stage_b=[{'verifications': [row]}])
                    ).create_run({'current_project': 'alpha'})
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'deep_verified')
        revise(1, 'B')
        revise(2, 'C')
        self.mem.dreaming_engine().restore_claim(cid)
        self.assertEqual(self.store.dream_claim_get(cid)['text'], 'A')

    def test_07_approval_of_replacement_must_not_append_conflicting_preference(self):
        self.pref_change()
        cand = self.store.dream_claim_list(scope='*', statuses=('candidate',))
        if cand:
            self.mem.dreaming_engine().confirm_claim(cand[0]['id'])
        text = self.mem.front.user_snapshot()['text']
        self.assertIn('默认用英语', text)
        self.assertNotIn('默认用中文', text)

    def pref_change(self, instruction='以后所有项目一律默认用英语'):
        self.mem.front.replace_user('- 默认用中文\n', '')
        self.mem.dreaming_engine().reconcile('*', 1000)
        cid = self.store.dream_claim_list(scope='*')[0]['id']
        eid = self.mem.add_event('决定', instruction, ts=2000, viewpoint='user')
        result = self.inc('*', [{'operation': 'SUPERSEDE', 'claim_id': cid, 'base_version': 1,
                        'text': '默认用英语', 'evidence': [eid], 'reason': '明确的长期全局要求'}])
        self.assertEqual(result['status'], 'ok', result)
        return cid

    def test_08_explicit_long_term_preference_takes_effect_without_review(self):
        cid = self.pref_change()
        self.assertEqual((self.mem.front.user_snapshot()['text'],
            self.store.dream_claim_get(cid)['status']), ('- 默认用英语\n', 'pending'))

    def test_09_stale_summary_add_must_not_overwrite_human(self):
        eid = self.mem.add_event('决定', '已经支持 Linux', project='alpha')
        def race(messages, tools):
            old = self.mem.front.project_snapshot('alpha')['summary']
            self.mem.front.replace_project('alpha', summary='人工填写的项目简介', expected_summary=old)
            return {'role': 'assistant', 'content': json.dumps({'intents': [
                {'operation': 'ADD', 'file': 'summary.md', 'section': 'summary',
                 'text': '模型根据旧快照生成的简介', 'evidence': [eid]}]})}
        self.inc('alpha', race)
        self.assertIn('人工填写的项目简介', self.mem.front.project_snapshot('alpha')['summary'])

    def test_10_cross_project_negation_must_wake_target(self):
        eid, _ = self.seed()
        cursor = self.store.dream_progress_get('alpha')['cursor']
        self.mem.add_project('beta')
        new = self.mem.add_event('变更', '此前目标 A 已经作废', project='beta')
        self.store.add_edge(new, eid, '否定', 1.0, 'human')
        self.assertTrue(self.store.dream_changes_since('alpha', cursor),
                        'alpha received no change for a negated supporting event')

    def test_11_accepted_cancellation_survives_stage_a_checkpoint(self):
        self.mem.add_event('决定', '发布 A', project='alpha')
        d = Daemon(self.cfg)
        observed = []
        def call(messages, tools):
            rid = self.store.dream_runs(1)[0]['id']
            code, r = d.dream_route('POST', ['runs', str(rid), 'cancel'], {})
            observed.append((code, r['detail']['cancel_requested']))
            return {'findings': [], 'key_points': [], 'open_questions': []}
        d.dream_client = fixture.DeepFakeClient(stage_a=call)
        with patch.object(d, 'mem', return_value=self.mem):
            code, r = d.dream_route('POST', ['runs'], {'current_project': 'alpha'})
        self.assertEqual(observed, [(200, True)])
        self.assertEqual((r['detail']['cancelled'], r['detail']['stage_b_done']), (True, False))

    def test_12_ui_all_projects_scope_includes_filed_events(self):
        self.mem.add_project('beta')
        for project in ['alpha', 'beta', None]:
            self.mem.add_event('结果', '记录 '+str(project), project=project)
        # The UI labels "*" as All projects and omits unchecked flags.
        result = deep_engine(self.mem, client=fixture.DeepFakeClient()).estimate(
            {'current_project': '*', 'mode': 'all'})
        self.assertEqual(result['events_count'], 3, result['events_by_project'])

    def fill_history(self):
        for i in range(1200):
            self.mem.add_event('结果', f'测试编号 {i:04} 记录某一次版本切换的原因与结果',
                               project='alpha', ts=1000+i)

    def test_13_deep_batch_plan_fits_its_own_context(self):
        self.fill_history()
        client = fixture.DeepFakeClient()
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha', 'context_tokens': 8192,
             'max_model_calls': 100, 'max_output_tokens': 1200, 'max_tool_calls': 0})
        first = run['detail']['events_read']
        if run['status'] == 'partial':
            run = engine.resume_run(run['id'])
        self.assertEqual(run['detail']['events_read'], 1200,
            (first, run['detail']['events_read'], run['error'], len(client.calls)))

    def test_14_deep_synthesis_preserves_early_batches_or_reports_truncation(self):
        self.fill_history()
        seen = {}
        def read_batch(messages, tools):
            data = fixture._payload_from_user(messages[1]['content'])
            if 'batches' in data:
                seen['retained'] = sum(bool(b['findings']) for b in data['batches'])
                seen['total'] = len(data['batches'])
                return {'findings': [], 'key_points': [], 'open_questions': []}
            b = data['batch']
            facts = [{'statement': ('本批次记录了项目在部署及版本切换时的一项独立的长期经验。'*5)
                        +str(item['id']), 'event_ids': [item['id']], 'kind': 'fact', 'confidence': 0.9}
                     for item in b['events'][:9]]
            return {'findings': facts, 'key_points': [], 'open_questions': []}
        client = fixture.DeepFakeClient(stage_a=read_batch)
        run = deep_engine(self.mem, client=client).create_run(
            {'current_project': 'alpha', 'context_tokens': 9140, 'max_model_calls': 100,
             'max_output_tokens': 1200, 'max_tool_calls': 0})
        if run['status'] == 'ok':
            self.assertIn('retained', seen)
            self.assertEqual(seen['retained'], seen['total'],
                             f"{run['detail']['events_read']} read, synthesis batches {seen}")
        else:
            self.assertEqual(run['status'], 'partial', run.get('error'))

    def test_15_no_global_verification_when_ui_permission_unchecked(self):
        eid = self.mem.add_event('决定', '默认用英语')
        result = self.inc('*', [{'operation': 'ADD', 'file': 'user-preferences.md',
                    'section': 'preferences', 'text': '默认用英语', 'evidence': [eid]}])
        self.assertEqual(result['status'], 'ok')
        claim = self.store.dream_claim_list(scope='*')[0]
        self.assertEqual(claim['status'], 'pending')
        cid = claim['id']
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [
            {'claim_id': cid, 'base_version': 1, 'status': 'confirmed', 'reason': '确认',
             'event_ids': [eid]}], 'proposals': []}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': '*', 'mode': 'all'})
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending',
                         run['detail']['scope']['modifiable_targets'])

    def test_16_retry_after_failed_cursor_update_does_not_duplicate_add(self):
        eid = self.mem.add_event('决定', '采用数据库 B', project='alpha')
        edits = [{'operation': 'ADD', 'file': 'context.md', 'section': 'facts',
                  'text': '采用数据库 B', 'evidence': [eid]}]
        with patch.object(self.store, 'dream_progress_advance',
                          side_effect=RuntimeError('simulated interruption')):
            self.inc('alpha', edits)
        self.inc('alpha', edits)
        text = self.mem.front.project_snapshot('alpha')['context']
        self.assertEqual(text.count('采用数据库 B'), 1, text)

    def test_17_recheck_changed_evidence_before_deep_apply(self):
        eid, cid = self.seed('部署 A')
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [], 'proposals': [
            {'claim_id': cid, 'operation': 'MODIFY', 'new_text': '只允许部署 A',
             'support_event_ids': [eid], 'reason': '依据原事件', 'confidence': 0.9}]}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        self.assertEqual(run['status'], 'ok')
        self.assertIn('部署 A', self.mem.front.project_snapshot('alpha')['context'])
        self.assertNotIn('只允许部署 A', self.mem.front.project_snapshot('alpha')['context'])
        self.store.update_event(eid, text='用户明确取消 A，目标应为 B')
        try:
            engine.apply(run['id'], {'idempotency_key': 'review-17', 'revision': 1,
                           'decisions': [{'claim_id': cid, 'action': 'accept'}]})
        except DreamConflictError:
            pass
        self.assertNotIn('只允许部署 A', self.mem.front.project_snapshot('alpha')['context'])

    def test_18_actual_model_request_has_output_limit(self):
        from eventmem_core.dream_llm import OpenAIChatClient
        with patch('urllib.request.urlopen') as send:
            send.return_value.__enter__.return_value.read.return_value = (
                b'{"choices":[{"message":{"role":"assistant","content":"ok"}}]}')
            llm = self.cfg.dreaming.llm
            OpenAIChatClient(llm).complete([{'role': 'user', 'content': 'test'}])
            body = json.loads(send.call_args.args[0].data)
        self.assertEqual(body.get('max_completion_tokens', body.get('max_tokens')),
                         llm.max_output_tokens)

    def test_19_project_only_deep_keeps_related_text_in_scope(self):
        self.mem.add_project('beta')
        a = self.mem.add_event('决定', '项目 A 已经发布', project='alpha')
        b = self.mem.add_event('变更', '专属于 B 的记忆', project='beta')
        self.store.add_edge(b, a, '否定', 1.0, 'human')
        client = fixture.DeepFakeClient()
        run = deep_engine(self.mem, client=client).create_run(
            {'current_project': 'alpha', 'cross_project_read': False})
        self.assertEqual(run['detail']['events_read'], 1)
        payload = fixture._payload_from_user(client.calls[0][1]['content'])
        self.assertNotIn('专属于 B 的记忆', str(payload['batch']['events']))

    def test_20_hermes_graph_forget_cleans_derived_markdown(self):
        import importlib.util
        if importlib.util.find_spec('fastapi') is None:
            self.skipTest('Hermes graph handler requires fastapi')
        path = root / 'adapters/hermes/eventmem-graph/dashboard/plugin_api.py'
        spec = importlib.util.spec_from_file_location('review_graph', path)
        plugin = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(plugin)
        eid, _ = self.seed('已放弃设备 A')
        with patch.object(plugin, '_db_path', return_value=self.h.db):
            result = plugin.delete_event(eid)
        self.assertTrue(result['removed'])
        self.assertIsNone(self.mem.get_event(eid))
        self.assertNotIn('已放弃设备 A', self.mem.front.project_snapshot('alpha')['context'])

    def test_21_control_single_idle_preference_live_without_pending_marker(self):
        eid = self.mem.add_event('决定', '以后都用中文交流', ts=1000.0)
        edits = [{'operation': 'ADD', 'file': 'user-preferences.md', 'section': 'preferences',
                  'text': '默认用中文', 'evidence': [eid]}]
        client = fixture.ScriptedClient([edits])
        run = self.mem.dreaming_engine(client=client).maybe_run(now=1000.0+61*60)
        self.assertEqual(run['runs'][0]['status'], 'ok')
        self.assertEqual(self.store.dream_claim_list(scope='*')[0]['status'], 'pending')
        block = self.mem.front.system_prompt_block()
        self.assertIn('默认用中文', block)
        self.assertNotIn('pending', block)

    def test_22_control_deep_proposal_waits_for_user_action(self):
        eid, cid = self.seed('部署 A')
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [], 'proposals': [
            {'claim_id': cid, 'operation': 'MODIFY', 'new_text': '只允许部署 A',
             'support_event_ids': [eid], 'reason': '确认部署约束', 'confidence': 0.99}]}])
        run = deep_engine(self.mem, client=client).create_run({'current_project': 'alpha'})
        self.assertEqual(run['status'], 'ok')
        self.assertEqual(len(run['detail']['proposals']), 1)
        self.assertEqual(self.store.dream_claim_get(cid)['text'], '部署 A')
        self.assertNotIn('只允许部署 A', self.mem.front.project_snapshot('alpha')['context'])

    def test_23_rejected_deep_add_cannot_be_applied_by_generic_confirm(self):
        eid = self.mem.add_event('决定', '部署 A', project='alpha')
        proposal = {
            'operation': 'ADD', 'file': 'context.md', 'section': 'facts',
            'project': 'alpha', 'new_text': '只允许部署 A', 'support_event_ids': [eid],
            'reason': '确认部署约束', 'confidence': 0.9,
        }
        client = fixture.DeepFakeClient(stage_b=[
            {'verifications': [], 'proposals': [proposal]}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        cid = run['detail']['proposals'][0]['claim_id']
        engine.apply(run['id'], {
            'idempotency_key': 'review-23', 'revision': 1,
            'decisions': [{'claim_id': cid, 'action': 'reject'}],
        })
        d = Daemon(self.cfg, dream_client=fixture.DeepFakeClient())
        with patch.object(d, 'mem', return_value=self.mem):
            code, _ = d.dream_route('POST', ['claims', cid, 'confirm'], {})
        status = self.store.dream_run_get(run['id'])['detail']['proposals'][0]['status']
        self.assertNotIn('只允许部署 A', self.mem.front.project_snapshot('alpha')['context'],
                         (code, status))

    def test_24_control_explicit_correction_keyword_changes_preference(self):
        cid = self.pref_change('纠正：以后所有项目一律默认用英语')
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending')
        self.assertEqual(self.mem.front.user_snapshot()['text'], '- 默认用英语\n')

    def test_25_deep_run_forwards_per_run_output_limit(self):
        class LimitClient(fixture.DeepFakeClient):
            def __init__(self):
                super().__init__()
                self.limits = []

            def complete(self, messages, tools=None, max_output_tokens=None):
                self.limits.append(max_output_tokens)
                return super().complete(messages, tools=tools)

        self.mem.add_event('决定', '部署目标为 A', project='alpha')
        client = LimitClient()
        run = deep_engine(self.mem, client=client).create_run(
            {'current_project': 'alpha', 'max_output_tokens': 321})
        self.assertEqual(run['status'], 'ok')
        self.assertTrue(client.limits)
        self.assertEqual(set(client.limits), {321})

    def test_26_incremental_prompt_examples_are_valid(self):
        from eventmem_core.dreaming import FILE_SECTIONS

        engine = self.mem.dreaming_engine()
        for scope in ('alpha', '*'):
            prompt = engine._system_prompt(scope, [], [])
            line = next(line for line in prompt.splitlines()
                        if line.startswith('Intent examples: '))
            examples = json.loads(line[len('Intent examples: '):])
            add = next(item for item in examples if item['operation'] == 'ADD')
            self.assertIn(add['file'], engine._files(scope))
            self.assertIn(add['section'], FILE_SECTIONS[add['file']])

    def test_27_forget_one_of_two_sources_after_confirm(self):
        a = self.mem.add_event('结果', '主机 1 的日志存储于本机', project='alpha')
        b = self.mem.add_event('结果', '另一份手册也要求日志存放在本地', project='alpha')
        item = self.new_fact(a, '日志保存在本地')
        item['evidence'] = [a, b]
        self.assertEqual(self.inc('alpha', [item])['status'], 'ok')
        cid = self.store.dream_claim_list(scope='alpha')[0]['id']
        self.assertEqual(self.action(cid, 'confirm', {'version': 1})[0], 200)
        self.assertIn(item['text'], self.context())
        self.assertTrue(self.mem.forget(a))
        self.assertIsNotNone(self.mem.get_event(b))
        self.assertIn(item['text'], self.context())

    def test_28_confirm_supersede_candidate_replaces_old_preference(self):
        self.mem.front.replace_user('- 默认用中文\n', '')
        self.mem.dreaming_engine().reconcile('*', 1000)
        cid = self.store.dream_claim_list(scope='*')[0]['id']
        eid = self.mem.add_event('决定', '我更喜欢用英语回答问题', ts=2000, viewpoint='user')
        result = self.inc('*', [{'operation': 'SUPERSEDE', 'claim_id': cid,
                           'base_version': 1, 'text': '默认用英语', 'evidence': [eid],
                           'reason': '待确认替代'}])
        self.assertEqual(result['status'], 'ok', result)
        candidates = self.store.dream_claim_list(scope='*', statuses=('candidate',))
        self.assertEqual(len(candidates), 1)
        self.assertEqual(self.action(candidates[0]['id'], 'confirm',
                                     {'version': candidates[0]['version']})[0], 200)
        text = self.mem.front.user_snapshot()['text']
        self.assertIn('默认用英语', text)
        self.assertNotIn('默认用中文', text)

    def test_29_verify_cannot_rely_only_on_old_version_evidence(self):
        old, cid = self.seed('发布目标为 A')
        self.h.refine_claim(self.mem, 'alpha', self.store.dream_claim_get(cid),
                            '发布目标为 B', '新版切换到 B 环境', 2000)
        row = {'claim_id': cid, 'base_version': 2, 'status': 'confirmed',
               'event_ids': [old], 'reason': '只引用版本 1 的证据'}
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [row], 'proposals': []}])
        deep_engine(self.mem, client=client).create_run({'current_project': 'alpha'})
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending')

    def test_30_changed_evidence_blocks_deep_proposal(self):
        eid, cid = self.seed('部署 A')

        def stage_b(messages, tools):
            self.store.update_event(eid, text='已停用 A，改用 B')
            return {'verifications': [], 'proposals': [
                {'claim_id': cid, 'operation': 'MODIFY', 'new_text': '只允许部署 A',
                 'support_event_ids': [eid], 'reason': '依据旧版', 'confidence': 0.95}]}

        engine = deep_engine(self.mem, client=fixture.DeepFakeClient(stage_b=[stage_b]))
        run = engine.create_run({'current_project': 'alpha'})
        if run['status'] == 'ok' and run['detail'].get('proposals'):
            try:
                engine.apply(run['id'], {'idempotency_key': 'review-30', 'revision': 1,
                             'decisions': [{'claim_id': cid, 'action': 'accept'}]})
            except DreamConflictError:
                pass
        self.assertNotIn('只允许部署 A', self.context())

    def test_31_moved_evidence_not_read_in_stage_b(self):
        eid, _ = self.seed('曾在 A 工作')
        self.mem.add_project('beta')
        self.store.update_event(eid, project_id=self.store.require_project('beta'),
                                text='仅供 beta 读取的新内容')
        self.mem.add_event('结果', 'alpha 的普通记录', project='alpha')
        client = fixture.DeepFakeClient()
        run = deep_engine(self.mem, client=client).create_run(
            {'current_project': 'alpha', 'cross_project_read': False})
        self.assertEqual(run['status'], 'ok', run.get('error'))
        self.assertGreaterEqual(len(client.calls), 2)
        sent = json.dumps(client.calls, ensure_ascii=False)
        self.assertNotIn('仅供 beta 读取的新内容', sent)

    def test_32_forget_does_not_mutate_unrelated_project_changes(self):
        self.mem.add_project('beta')
        removed = self.mem.add_event('结果', 'SQLite', project='alpha')
        keep = self.mem.add_event('结果', 'beta 使用 SQLite 做缓存', project='beta')
        self.assertTrue(self.mem.forget(removed))
        changes = self.store.dream_changes_since('beta', 0)
        rows = [c for c in changes if c['event_id'] == keep and c['kind'] == 'event_add']
        self.assertEqual(rows[0]['payload']['text'], self.mem.get_event(keep)['text'])

    def test_33_resume_after_project_move_rechecks_scope(self):
        self.mem.add_project('beta')
        ids = [self.mem.add_event('决定', f'记录 {i} 的处理过程', ts=1000+i, project='alpha')
               for i in range(100)]
        client = fixture.DeepFakeClient()
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha', 'context_tokens': 2400,
                                 'max_output_tokens': 256, 'max_model_calls': 1,
                                 'cross_project_read': False})
        self.assertEqual(run['status'], 'partial')
        self.assertNotIn(ids[-1], run['detail']['batches'][0])
        self.store.update_event(ids[-1], project_id=self.store.require_project('beta'),
                                text='改归 beta 后才录入的记录')
        client.calls.clear()
        engine.resume_run(run['id'], body={'max_model_calls': 100, 'context_tokens': 8192})
        sent = json.dumps(client.calls, ensure_ascii=False)
        self.assertNotIn('改归 beta 后才录入的记录', sent)

    def test_34_independent_corroboration_does_not_abort_run(self):
        a, cid = self.seed('系统使用本地存储')
        b = self.mem.add_event('决定', '产品要求所有资料离线落盘，存储在本机', project='alpha')
        verdict = {'claim_id': cid, 'base_version': 1, 'status': 'confirmed',
                   'event_ids': [a, b], 'reason': '已有依据和新决定相互印证'}
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [verdict], 'proposals': []}])
        run = deep_engine(self.mem, client=client).create_run({'current_project': 'alpha'})
        self.assertEqual(run['status'], 'ok', run.get('error'))

    def test_35_confirm_without_version_does_not_approve_pending_text(self):
        eid, cid = self.seed('发布目标为 A')
        self.h.refine_claim(self.mem, 'alpha', self.store.dream_claim_get(cid),
                            '发布目标为 B', '新版切换到 B 环境', 2000)
        code, _ = self.action(cid, 'confirm', {})
        self.assertEqual(code, 400)
        claim = self.store.dream_claim_get(cid)
        self.assertEqual((claim['status'], claim['text']), ('pending', '发布目标为 B'))

    def test_36_R01_click_confirm_sends_displayed_version(self):
        if not shutil.which('node'):
            self.skipTest('R01 requires node on PATH')
        js = (root / 'core/eventmem_core/ui/app.js').read_text(encoding='utf-8')
        start = js.index('function renderDreamClaims(')
        stop = js.index('async function refreshArchiveDataOnly()', start)
        harness = r"""
        const posts = [], notices = [];
        const dreamClaims = [{id: "example", status: "pending", scope: "alpha",
            version: 7, file: "context.md", text: "发布目标为 B"}];
        const dreamClaimsError = "", t = x => x, esc = String;
        const dreamClaimStatusTone = String, dreamClaimStatusLabel = String;
        let dreamClaimActionErrorText = "", dreamClaimBusyKey = "";
        let dreamRejectingClaimId = "", dreamRejectReasonText = "";
        const showDreamClaimActionError = () => {};
        const dreamClaimActionError = e => String(e?.message || e);
        const dreamConflictFailure = () => false;
        const window = {confirm: () => true};
        const btn = {dataset:{claimAction:"confirm"}};
        const row = {dataset:{claimId:"example",claimVersion:"7",version:"7"},
                     querySelector: () => null, querySelectorAll: () => [btn]};
        const document = {activeElement: null};
        const list = {dataset: {}, querySelector: () => null, querySelectorAll: () => [row]};
        const dreamClaimContainers = () => [list];
        const toast = value => notices.push(value);
        const api = async (path, body) => posts.push([path,body]);
        const refreshDreamClaims = () => {}, refreshDreamRuns = () => {};
        const refreshArchiveDataOnly = () => {}, refreshDreamingOps = () => {};
        const refreshDreaming = async () => {}, openDreamClaimModal = () => {};
        const $ = () => null, syncDreamClaimFilters = () => {};
        const dreamUnavailable = false;
        """
        click = r"""
        renderDreamClaims();
        if (!list.innerHTML.includes('data-claim-action="confirm"')) throw Error("No button");
        btn.onclick().then(() => console.log(JSON.stringify({posts,notices})));
        """
        result = subprocess.run(['node', '-'], input=harness + js[start:stop] + click,
                                capture_output=True, text=True, check=True)
        got = json.loads(result.stdout)
        self.assertEqual(got['posts'], [['/api/dream/claims/example/confirm', {'version': 7}]],
                         got['notices'])

    def test_37_R04_forgotten_history_cannot_be_restored(self):
        old, _, cid = self.transition()
        self.assertTrue(self.mem.forget(old))
        self.assertIn('发布目标为 B', self.context())
        with self.assertRaises((DreamConflictError, DreamValidationError, KeyError)):
            self.mem.dreaming_engine().restore_claim(cid, version=1)
        self.assertNotIn('发布目标为 A', self.context())

    def test_38_R08_incremental_edit_before_write_invalidates_input(self):
        eid = self.mem.add_event('决定', '允许部署 A', project='alpha')

        def changed(messages, tools):
            self.store.update_event(eid, text='取消 A，改用 B')
            return [self.new_fact(eid, '允许部署 A')]

        self.inc('alpha', changed)
        self.assertNotIn('允许部署 A', self.context())

    def test_39_R13_rejected_add_is_not_a_previously_live_version(self):
        eid = self.mem.add_event('决定', '部署 A', project='alpha')
        proposal = {'operation': 'ADD', 'file': 'context.md', 'section': 'facts',
                    'project': 'alpha', 'new_text': '只允许部署 A',
                    'support_event_ids': [eid], 'reason': '提议', 'confidence': 0.9}
        client = fixture.DeepFakeClient(stage_b=[{'verifications': [], 'proposals': [proposal]}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        cid = run['detail']['proposals'][0]['claim_id']
        engine.apply(run['id'], {'idempotency_key': 'r13', 'revision': 1,
                                 'decisions': [{'claim_id': cid, 'action': 'reject'}]})
        self.action(cid, 'restore', {'version': 1})
        self.assertNotIn('只允许部署 A', self.context())

    def test_40_R15_local_default_is_not_global_user_instruction(self):
        self.pref_change('仅本次演示默认用英语')
        self.assertEqual(self.mem.front.user_snapshot()['text'], '- 默认用中文\n')

    def fill_history(self):
        for i in range(1200):
            self.mem.add_event('结果', f'测试编号 {i:04} 记录某一次版本切换的原因与结果',
                               project='alpha', ts=1000+i)

    def test_41_R02_incremental_backlog_makes_progress(self):
        for i in range(60):
            self.mem.add_event('结果', f'编号 {i:04} 回归测试已完成',
                               ts=1000+i, project='alpha')
        engine = self.mem.dreaming_engine(client=fixture.ScriptedClient([[], []]))
        results = [engine.run_scope('alpha') for _ in range(2)]
        self.assertGreater(self.store.dream_progress_get('alpha')['cursor'], 0, results)

    def test_42_R09_overlapping_incremental_runs_do_not_duplicate(self):
        eid = self.mem.add_event('决定', '归档在本地', project='alpha')
        item = self.new_fact(eid, '归档在本地')

        def second_worker(messages, tools):
            self.inc('alpha', [item])
            return [item]

        self.inc('alpha', second_worker)
        self.assertEqual(self.context().count(item['text']), 1, self.context())

    def test_43_R11_large_context_1200_events_still_fit(self):
        self.fill_history()
        observations = {}
        for limit in (8192, 32768, 65536):
            client = fixture.DeepFakeClient()
            engine = deep_engine(self.mem, client=client)
            run = engine.create_run({'current_project': 'alpha', 'context_tokens': limit,
                                     'max_output_tokens': 512,
                                     'max_model_calls': 100, 'max_tool_calls': 0})
            first = run['detail']['events_read']
            if run['status'] == 'partial':
                run = engine.resume_run(run['id'])
            observations[limit] = (first, run['detail']['events_read'],
                                   run['error'], len(client.calls))
        self.assertTrue(all(v[1] == 1200 for v in observations.values()), observations)

    def test_44_R12_stage_B_scales_with_active_claims(self):
        for i in range(30):
            self.h.seed_claims(self.mem, 'alpha', [f'长期约束 {i} 归档需要存放在本机'],
                               ts=1000+i*20)
        client = fixture.DeepFakeClient()
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha', 'max_model_calls': 100})
        self.assertEqual(run['detail']['events_read'], 30)
        if run['status'] == 'partial':
            run = engine.resume_run(run['id'])
        self.assertTrue(run['detail']['stage_b_done'],
                        (run['detail']['stage'], run['error'], len(client.calls)))

    def test_45_R20_range_run_does_not_hide_unread_period(self):
        self.mem.add_event('决定', '上次完整读取', project='alpha', ts=1000)
        engine = deep_engine(self.mem, client=fixture.DeepFakeClient())
        first = engine.create_run({'current_project': 'alpha'})
        self.assertEqual(first['status'], 'ok')
        unread = self.mem.add_event('结果', '还未阅读', project='alpha', ts=1500)
        self.mem.add_event('结果', '仅检查这一天', project='alpha', ts=2000)
        short = engine.create_run({'current_project': 'alpha', 'mode': 'range',
                                   'after_ts': 1999})
        self.assertEqual(short['status'], 'ok')
        self.assertNotIn(unread, short['detail']['event_ids'])
        next_run = engine.create_run({'current_project': 'alpha', 'mode': 'since_last'})
        self.assertIn(unread, next_run['detail']['event_ids'])


class ThirdReview(unittest.TestCase):
    """Coverage for the 04196ab third review (C01-C14, C18-C20)."""

    def setUp(self):
        self.h = fixture.DreamingM2Tests()
        self.addCleanup(self.h.doCleanups)
        self.h.setUp()
        self.mem, self.cfg = self.h.make_mem()
        self.mem.add_project('alpha')
        self.store = self.mem.store

    def context(self):
        return self.mem.front.project_snapshot('alpha')['context']

    def inc(self, scope, intents):
        return self.mem.dreaming_engine(
            client=fixture.ScriptedClient([intents])).run_scope(scope)

    def seed(self, text='部署 A'):
        ids, claims = self.h.seed_claims(self.mem, 'alpha', [text])
        return ids[0], claims[0]['id']

    def seed_many(self, n):
        for i in range(n):
            self.h.seed_claims(self.mem, 'alpha',
                               [f'长期约束 {i} 归档需要存放在本机'], ts=1000 + i * 20)

    def confirm(self, claim):
        daemon = Daemon(self.cfg, dream_client=fixture.DeepFakeClient())
        with patch.object(daemon, 'mem', return_value=self.mem):
            return daemon.dream_route('POST', ['claims', claim['id'], 'confirm'],
                                      {'version': claim['version']})

    def apply_change(self, cid, support, oppose=None):
        proposal = {'claim_id': cid, 'operation': 'MODIFY', 'new_text': '只允许部署 A',
                    'support_event_ids': support, 'oppose_event_ids': oppose or [],
                    'confidence': 0.9, 'reason': '复核部署目标'}
        client = fixture.DeepFakeClient(
            stage_b=[{'proposals': [proposal], 'verifications': []}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        self.assertEqual(run['status'], 'ok', run.get('error'))
        engine.apply(run['id'], {'revision': 1, 'idempotency_key': 'apply-once',
                                 'decisions': [{'claim_id': cid, 'action': 'accept'}]})
        self.assertIn('只允许部署 A', self.context())
        return engine, run['id']

    def test_C01_forget_after_rollback(self):
        eid, cid = self.seed()
        engine, rid = self.apply_change(cid, [eid])
        engine.rollback(rid, {'idempotency_key': 'rollback-once'})
        self.assertIn('- 部署 A', self.context())
        self.assertTrue(self.mem.forget(eid))
        self.assertIsNone(self.mem.get_event(eid))
        self.assertNotIn('部署 A', self.context())

    def test_C02_counterevidence_alone_cannot_sustain_a_claim(self):
        eid, cid = self.seed()
        other = self.mem.add_event('变更', '已经终止 A 方案', project='alpha')
        self.apply_change(cid, [eid], [other])
        self.mem.forget(eid)
        self.assertIsNotNone(self.mem.get_event(other))
        self.assertNotIn('只允许部署 A', self.context())

    def test_C03_unrelated_log_text_contains_numeric_id(self):
        self.mem.add_project('beta')
        a = self.mem.add_event('结果', 'SQLite', project='alpha')
        b = self.mem.add_event('结果', f'第 {a} 期项目计划采用 SQLite', project='beta')
        self.mem.forget(a)
        rows = self.store.dream_changes_since('beta', 0)
        row = next(r for r in rows if r['event_id'] == b and r['kind'] == 'event_add')
        self.assertEqual(row['payload']['text'], self.mem.get_event(b)['text'])

    def test_C04_v15_upgrade_backfills_evidence_and_forget_cleans_markdown(self):
        folder = self.h.root / 'upgrade_c04'
        folder.mkdir()
        db, front = folder / 'old.db', folder / 'front'
        old, _ = self.h.make_mem(db=db, front=front)
        old.add_project('alpha')
        eid = old.add_event('结果', '内部决议选用 A', project='alpha')
        old.front.replace_project('alpha', context='## facts\n- 内部决议选用 A\n',
                                  expected_context='')
        cid, manual_id, now = 'clm_v15_confirm', 'clm_v15_manual', 1000.0
        with old.store.dream_transaction():
            old.store._db.execute(
                'INSERT INTO dream_claims(id,scope,project,file,section,text,text_sha,status,'
                'version,created_ts,updated_ts,confirmed_ts,source) '
                'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (cid, 'alpha', 'alpha', 'context.md', 'facts', '内部决议选用 A', 'x' * 64,
                 'human_confirmed', 2, now, now, now, 'dream'))
            old.store._db.execute(
                'INSERT INTO dream_versions(claim_id,version,text,status,created_ts,reason,'
                'base_version,evidence,ever_live,invalidated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                (cid, 1, '内部决议选用 A', 'human_confirmed', now, 'seed', None,
                 '{"support":[%d]}' % eid, 1, 0))
            old.store._db.execute(
                'INSERT INTO dream_versions(claim_id,version,text,status,created_ts,reason,'
                'base_version,evidence,ever_live,invalidated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                (cid, 2, '内部决议选用 A', 'human_confirmed', now, 'confirmed', 1,
                 None, 1, 0))
            old.store._db.execute(
                'INSERT INTO dream_evidence(claim_id,claim_version,event_id,ts,relation) '
                'VALUES(?,?,?,?,?)', (cid, 1, eid, now, 'support'))
            old.store._db.execute(
                'INSERT INTO dream_claims(id,scope,project,file,section,text,text_sha,status,'
                'version,created_ts,updated_ts,confirmed_ts,source) '
                'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (manual_id, 'alpha', 'alpha', 'context.md', 'facts', '手写内容', 'y' * 64,
                 'human_confirmed', 1, now, now, now, 'human'))
            old.store._db.execute(
                'INSERT INTO dream_versions(claim_id,version,text,status,created_ts,reason,'
                'base_version,evidence,ever_live,invalidated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                (manual_id, 1, '手写内容', 'human_confirmed', now, 'manual', None,
                 None, 1, 0))
        old.store.close()
        # Convert the version table to the real v15 shape (no ever_live/invalidated)
        # and mark the database as schema v15 before reopening through ensure_schema.
        conn = sqlite3.connect(db)
        conn.execute('BEGIN')
        conn.execute('ALTER TABLE dream_versions RENAME TO dream_versions_v16')
        conn.execute(
            'CREATE TABLE dream_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, '
            'claim_id TEXT NOT NULL, version INTEGER NOT NULL, text TEXT NOT NULL, '
            'status TEXT NOT NULL, created_ts REAL NOT NULL, run_id INTEGER, '
            "reason TEXT NOT NULL DEFAULT '', base_version INTEGER, evidence TEXT, "
            'UNIQUE(claim_id, version))')
        conn.execute(
            'INSERT INTO dream_versions(id,claim_id,version,text,status,created_ts,run_id,'
            'reason,base_version,evidence) SELECT id,claim_id,version,text,status,'
            'created_ts,run_id,reason,base_version,evidence FROM dream_versions_v16')
        conn.execute('DROP TABLE dream_versions_v16')
        conn.execute("UPDATE meta SET value='15' WHERE key='schema_version'")
        conn.commit()
        conn.close()

        current, _ = self.h.make_mem(db=db, front=front)
        self.assertGreaterEqual(int(current.store._db.execute(
            "SELECT value FROM meta WHERE key='schema_version'").fetchone()[0]), 16)
        ev = current.store.dream_evidence_claim(cid)
        self.assertEqual([(r['event_id'], r['claim_version'], r['relation']) for r in ev],
                         [(eid, 2, 'support')])
        self.assertEqual(current.store.dream_evidence_claim(manual_id), [])
        self.assertEqual(current.store.dream_versions(manual_id)[0]['text'], '手写内容')
        self.assertTrue(current.forget(eid))
        self.assertIsNone(current.get_event(eid))
        self.assertIsNone(current.store.dream_claim_get(cid))
        self.assertNotIn('内部决议选用 A', current.front.project_snapshot('alpha')['context'])
        self.assertEqual(current.store.dream_claim_get(manual_id)['text'], '手写内容')

    def pref(self, instruction, target_text='默认用英语'):
        current = self.store.dream_claim_list(scope='*', statuses=('human_confirmed',))[0]
        eid = self.mem.add_event('决定', instruction, viewpoint='user')
        self.assertEqual(self.inc('*', [{
            'operation': 'SUPERSEDE', 'claim_id': current['id'],
            'base_version': current['version'], 'text': target_text,
            'evidence': [eid], 'reason': '测试偏好适用范围',
        }])['status'], 'ok')

    def chinese_pref(self):
        self.mem.front.replace_user('- 默认用中文\n', '')
        self.mem.dreaming_engine().reconcile('*', 1000)

    def test_C05_stale_candidate_does_not_overwrite_newer_preference(self):
        self.chinese_pref()
        self.pref('我更喜欢用英语回答问题')
        pending = self.store.dream_claim_list(scope='*', statuses=('candidate',))[0]
        self.pref('纠正：今后所有项目都默认用日语', '默认用日语')
        self.assertIn('默认用日语', self.mem.front.user_snapshot()['text'])
        code, _ = self.confirm(pending)
        self.assertIn('默认用日语', self.mem.front.user_snapshot()['text'], code)

    def test_C06_temporary_negation_is_not_permanent(self):
        self.chinese_pref()
        self.pref('仅本次演示不要用中文，今天改用英语')
        self.assertEqual(self.mem.front.user_snapshot()['text'], '- 默认用中文\n')

    def test_C07_room_for_one_read_only_call(self):
        for i in range(60):
            self.mem.add_event('结果', f'编号 {i:04} 回归测试已完成',
                               ts=1000 + i, project='alpha')
        results = []
        for _ in range(2):
            client = fixture.ScriptedClient(
                [tool_call('list_events', {'limit': 1}), []])
            r = self.mem.dreaming_engine(client=client).run_scope('alpha')
            results.append(r.get('error', r.get('status')))
        self.assertGreater(self.store.dream_progress_get('alpha')['cursor'], 0, results)

    def test_C08_first_finding_reaches_at_least_one_stage_B_batch(self):
        self.seed_many(29)
        events = self.store.dream_events(project='alpha')
        findings = [{'statement': f'独立发现{i} ' + '项目在发布前需要核对每个环境的差异。' * 4,
                     'event_ids': [e['id']], 'kind': 'fact', 'confidence': 0.9}
                    for i, e in enumerate(events[:10])]
        client = fixture.DeepFakeClient(
            stage_a={'findings': findings, 'key_points': [], 'open_questions': []})
        run = deep_engine(self.mem, client=client).create_run(
            {'current_project': 'alpha', 'max_model_calls': 100})
        self.assertEqual(len(run['detail']['findings']), 10)
        if run['status'] == 'partial':
            return
        self.assertEqual(run['status'], 'ok', run.get('error'))
        batches = [fixture._payload_from_user(m[1]['content']) for m in client.calls
                   if 'validation and proposal stage' in m[0]['content']]
        counts = [len(b['findings']) for b in batches]
        seen = {f['statement'] for b in batches for f in b['findings']}
        self.assertEqual(len(seen), 10, counts)

    def test_C09_empty_verification_is_not_counted_as_verified(self):
        _, cid = self.seed()
        client = fixture.DeepFakeClient()
        run = deep_engine(self.mem, client=client).create_run({'current_project': 'alpha'})
        self.assertEqual(run['status'], 'ok')
        self.assertEqual(self.store.dream_claim_get(cid)['status'], 'pending')
        self.assertEqual(run['detail'].get('stage_b_verified', 0), 0)

    def test_C10_malformed_proposals_cannot_advance_success_baseline(self):
        self.seed()
        client = fixture.DeepFakeClient(
            stage_b=[{'proposals': {'operation': 'MODIFY'}}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        self.assertNotEqual(run['status'], 'ok', run['detail'].get('stage_b_done'))

    def test_C11_retry_invalid_batch_with_valid_model_reply(self):
        self.seed()
        invalid = {'verifications': [{'claim_id': 'missing', 'base_version': 1,
                   'event_ids': [987654], 'reason': 'not in selected project'}]}
        client = fixture.DeepFakeClient(
            stage_b=[invalid, {'verifications': [], 'proposals': []}])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha'})
        if run['status'] == 'ok':
            self.assertTrue(run['detail'].get('conflicts')
                            or run['detail'].get('verification_conflicts'))
            return
        before = len(client.calls)
        retry = engine.resume_run(run['id'])
        self.assertEqual(retry['status'], 'ok',
                         (len(client.calls) - before, retry.get('error')))

    def test_C12_resumed_batch_verification_respects_old_evidence_snapshot(self):
        self.seed_many(80)
        seen = {}

        def first_answer(messages, tools):
            payload = fixture._payload_from_user(messages[1]['content'])
            c = payload['claims'][0]
            seen.update(cid=c['claim_id'], eid=c['evidence'][0])
            return {'verifications': [{
                'claim_id': seen['cid'], 'base_version': c['version'],
                'status': 'confirmed', 'reason': '依据第一批读取的旧决定',
                'event_ids': [seen['eid']]}], 'proposals': []}

        client = fixture.DeepFakeClient(stage_b=[first_answer])
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha', 'max_model_calls': 2,
                                 'context_tokens': 8192, 'max_output_tokens': 1200})
        self.assertTrue(run['detail'].get('stage_b_batches'))
        self.assertEqual(run['status'], 'partial')
        self.assertTrue(seen, 'Expected a completed batch before the interruption')
        self.assertEqual(self.store.dream_claim_get(seen['cid'])['status'], 'pending')
        self.store.update_event(seen['eid'], text='明确取消原决定，改为远程归档')
        after = engine.resume_run(run['id'], body={'max_model_calls': 100})
        self.assertNotEqual(after['status'], 'error')
        self.assertNotEqual(self.store.dream_claim_get(seen['cid'])['status'],
                            'deep_verified', after['status'])

    def test_C13_followup_reads_only_current_project(self):
        eid = self.mem.add_event('决定', 'alpha 决议', project='alpha')
        self.mem.add_project('beta')

        class FollowupReader(fixture.DeepFakeClient):
            asked = False

            def complete(self, messages, tools=None):
                if 'isolated follow-up workspace' in messages[0]['content'] and not self.asked:
                    self.asked = True
                    return tool_call('expand', {'event_id': eid})
                return super().complete(messages, tools=tools)

        client = FollowupReader()
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({'current_project': 'alpha', 'cross_project_read': False})
        self.assertEqual(run['status'], 'ok')
        self.store.update_event(eid, project_id=self.store.require_project('beta'),
                                text='已移至 beta 后的新内容')
        self.assertFalse(self.store.dream_event_in_project(eid, 'alpha'))
        client.calls.clear()
        try:
            engine.followup(run['id'], {'question': '重新核对当时那条证据'})
        except DreamConflictError:
            pass
        self.assertTrue(client.asked, 'Expected an expand request during follow-up')
        self.assertNotIn('已移至 beta 后的新内容',
                         json.dumps(client.calls, ensure_ascii=False),
                         'Follow-up received post-move beta text')

    def test_C14_new_claims_should_not_require_reading_all_other_project_edges(self):
        self.mem.add_project('beta')
        other = {self.mem.add_event('结果', f'无关联项目事件 {i}', project='beta')
                 for i in range(1200)}
        self.mem.add_event('决定', '本地任务', project='alpha')
        with patch.object(self.store, 'edges_into', wraps=self.store.edges_into) as incoming, \
             patch.object(self.store, 'edges_from', wraps=self.store.edges_from) as outgoing:
            run = self.inc('alpha', [])
        self.assertEqual(run['status'], 'ok', run)
        unrelated = sum(c.args[0] in other
                        for c in incoming.call_args_list + outgoing.call_args_list)
        self.assertLess(unrelated, len(other), f'{unrelated} edge reads for unrelated events')

    def test_C18_followup_on_a_batched_run(self):
        self.seed_many(55)
        engine = deep_engine(self.mem, client=fixture.DeepFakeClient())
        run = engine.create_run({'current_project': 'alpha', 'max_model_calls': 100})
        if run['status'] == 'partial':
            self.skipTest('No completed run to follow up on in this implementation')
        self.assertEqual(run['status'], 'ok', run.get('error'))
        updated = engine.followup(run['id'], {'question': '请继续分析'})
        self.assertEqual(updated['detail']['followups'][-1]['answer'], 'ok')

    def short_manual_context(self):
        raw = '## facts\n' + ''.join(f'- 归档约束 {i}\n' for i in range(120))
        path = self.h.context_path('alpha')
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(raw, encoding='utf-8')
        self.mem.dreaming_engine().reconcile('alpha', 1000)
        self.assertEqual(len(self.store.dream_claim_list(scope='alpha')), 120)
        self.mem.add_event('决定', '本地任务', project='alpha')

    def test_C19_one_new_event_with_short_existing_context(self):
        self.short_manual_context()
        result = self.inc('alpha', [])
        self.assertEqual(result['status'], 'ok', result.get('error'))
        self.assertGreater(self.store.dream_progress_get('alpha')['cursor'], 0)

    def test_C20_estimate_accounts_for_planned_stage_B_batches(self):
        self.short_manual_context()
        client = fixture.DeepFakeClient()
        engine = deep_engine(self.mem, client=client)
        body = {'current_project': 'alpha', 'max_model_calls': 100}
        estimate = engine.estimate(body)['estimated_model_calls']
        run = engine.create_run(body)
        self.assertTrue(run['detail'].get('stage_b_batches'))
        self.assertEqual(run['status'], 'ok', run.get('error'))
        self.assertGreaterEqual(estimate, len(client.calls), 'No tool use or retries in this fixture')


def verification(cid, version, ids):
    return {"verifications": [{"claim_id": cid, "base_version": version,
            "event_ids": ids, "status": "confirmed", "reason": "已根据本批读取的依据复核"}],
            "proposals": []}


def proposal(a, *, op="ADD", cid=None, text="只允许部署 A", oppose=(), summary=False):
    p = {"operation": op, "new_text": text, "support_event_ids": [a],
         "oppose_event_ids": list(oppose), "confidence": .94, "reason": "复核部署计划"}
    if cid:
        p["claim_id"] = cid
    else:
        p.update(file="summary.md" if summary else "context.md",
                 section="summary" if summary else "facts", project="alpha")
    return {"proposals": [p], "verifications": []}


class FourthReview(unittest.TestCase):
    def setUp(self):
        self.h = fixture.DreamingM2Tests()
        self.addCleanup(self.h.doCleanups)
        self.h.setUp()
        self.mem, self.cfg = self.h.make_mem()
        self.mem.add_project("alpha")
        self.store = self.mem.store

    def event(self, text):
        return self.mem.add_event("决定", text, project="alpha")

    def seed(self, text="原计划采用本地部署"):
        ids, cs = self.h.seed_claims(self.mem, "alpha", [text])
        return ids[0], cs[0]["id"]

    def seed_many(self, count):
        for i in range(count):
            self.h.seed_claims(self.mem, "alpha", [f"长期约束 {i} 归档需要存放在本机"],
                               ts=1000+i*20)

    def context(self):
        return self.mem.front.read_context_raw("alpha")

    def inc(self, intents, scope="alpha"):
        return self.mem.dreaming_engine(
            client=fixture.ScriptedClient([intents])).run_scope(scope)

    def run_deep(self, client, **kwargs):
        engine = deep_engine(self.mem, client=client)
        run = engine.create_run({"current_project": "alpha", **kwargs})
        return engine, run

    def accept(self, engine, run):
        self.assertEqual(run["status"], "ok", run.get("error"))
        p = run["detail"]["proposals"][0]
        engine.apply(run["id"], {"revision": 1, "idempotency_key": "accept-once",
                     "decisions": [{"claim_id": p["claim_id"], "action": "accept"}]})
        return p["claim_id"]

    def approve(self, candidate):
        d = Daemon(self.cfg, dream_client=fixture.DeepFakeClient())
        with patch.object(d, "mem", return_value=self.mem):
            return d.dream_route("POST", ["claims", candidate["id"], "confirm"],
                                 {"version": candidate["version"]})[0]

    def test_H01_rollback_must_not_revive_forgotten_old_version(self):
        old, cid = self.seed("旧计划采用独立机房")
        new = self.event("新决议仅允许部署 A")
        d, r = self.run_deep(fixture.DeepFakeClient(
            stage_b=[proposal(new, op="MODIFY", cid=cid)]))
        self.accept(d, r)
        self.assertTrue(self.mem.forget(old))
        self.assertIsNone(self.mem.get_event(old))
        self.assertIn("只允许部署 A", self.context())
        version = self.store.dream_version_get(cid, 1)
        if version is not None:
            self.assertTrue(version["invalidated"])
        try:
            d.rollback(r["id"], {"idempotency_key": "undo-once"})
        except (DreamConflictError, DreamValidationError):
            pass
        self.assertNotIn("旧计划采用独立机房", self.context())

    def test_H02_forget_while_stage_A_is_waiting(self):
        text = "撤回的试用计划代号红枫"
        eid = self.event(text)

        def waiting(messages, tools):
            self.assertIn(text, messages[1]["content"])
            with ThreadPoolExecutor(max_workers=1) as executor:
                self.assertTrue(executor.submit(self.mem.forget, eid).result(timeout=5))
            return {"findings": [{"statement": text, "event_ids": [eid],
                    "kind": "fact", "confidence": .90}]}

        client = fixture.DeepFakeClient(stage_a=waiting)
        d, r = self.run_deep(client)
        self.assertIsNone(self.mem.get_event(eid))
        stored = self.store.dream_run_get(r["id"])["detail"]
        leaked = (text in json.dumps(stored, ensure_ascii=False),
                  text in json.dumps(client.calls[1:], ensure_ascii=False))
        self.assertEqual(leaked, (False, False), "(persisted in run, sent to later model)")

    def test_H03_forget_cleans_other_transactions_snapshots(self):
        marker = "旧归档位置浮云档案馆"
        eid, _ = self.seed(marker)
        self.seed("无关事项仍需保留")
        self.assertTrue(self.mem.forget(eid))
        self.assertNotIn(marker, self.context())
        self.assertIn("无关事项仍需保留", self.context())
        rows = self.store._db.execute(
            "SELECT id,kind,status,files FROM dream_write_intents").fetchall()
        hits = [(r["id"], r["kind"], r["status"]) for r in rows
                if marker in json.dumps(json.loads(r["files"] or "[]"), ensure_ascii=False)]
        self.assertEqual(hits, [], "An unrelated write still stores forgotten text")

    def test_H04_followup_mem_recall_obeys_project_move(self):
        self.mem.add_project("beta")
        eid = self.event("alpha 发布安排")
        moved = "更新后仅在乙项目存在的发布安排"

        class Reader(fixture.DeepFakeClient):
            asked = False

            def complete(self, messages, tools=None):
                if "isolated follow-up workspace" in messages[0]["content"] and not self.asked:
                    self.asked = True
                    return tool_call("mem_recall", {"query": "发布安排"})
                return super().complete(messages, tools=tools)

        client = Reader()
        d, r = self.run_deep(client, cross_project_read=False)
        self.assertEqual(r["status"], "ok")
        self.store.update_event(eid, project_id=self.store.require_project("beta"), text=moved)
        self.assertFalse(self.store.dream_event_in_project(eid, "alpha"))
        client.calls.clear()
        try:
            d.followup(r["id"], {"question": "核对发布安排"})
        except DreamingError:
            pass
        self.assertTrue(client.asked)
        self.assertFalse(moved in json.dumps(client.calls, ensure_ascii=False),
                         "mem_recall passed post-move beta text to the alpha model")

    def test_H05_add_summary_cannot_hide_replacement_of_existing_text(self):
        before = "手工摘要，必须保留交付约定"
        self.mem.front.write_summary("alpha", before)
        eid = self.event("新交付范围")
        d, r = self.run_deep(fixture.DeepFakeClient(
            stage_b=[proposal(eid, summary=True, text="仅描述新范围")]))
        if not r["detail"].get("proposals"):
            self.assertEqual(self.mem.front.read_summary("alpha"), before)
            return
        p = r["detail"]["proposals"][0]
        try:
            self.accept(d, r)
        except (DreamConflictError, DreamValidationError):
            self.assertEqual(self.mem.front.read_summary("alpha"), before)
            return
        if self.mem.front.read_summary("alpha") != before:
            self.assertIn(before, p.get("diff", ""), "Summary replaced without showing removal")
            self.assertEqual(p.get("old_text"), before)

    def test_H06_deep_add_with_counterevidence(self):
        positive = self.event("决定继续执行 A")
        negative = self.event("取消部署 A")
        d, r = self.run_deep(fixture.DeepFakeClient(
            stage_b=[proposal(positive, oppose=[negative])]))
        self.accept(d, r)
        self.assertIn("只允许部署 A", self.context())
        self.assertTrue(self.mem.forget(positive))
        self.assertIsNotNone(self.mem.get_event(negative))
        self.assertNotIn("只允许部署 A", self.context())

    def test_H07_stale_batch_is_actually_rerun_before_success(self):
        eid, cid = self.seed()

        def change_during_review(messages, tools):
            self.store.update_event(eid, text="已取消本地部署")
            return verification(cid, 1, [eid])

        client = fixture.DeepFakeClient(stage_b=[change_during_review, {"verifications": []}])
        d, run = self.run_deep(client)
        if "stage_b_batches" not in run["detail"]:
            self.skipTest("No Stage B batch planner")
        if run["status"] != "partial":
            self.assertTrue(run["detail"].get("conflicts") or
                            any("已取消本地部署" in m[1]["content"] for m in client.calls))
            return
        before = len(client.calls)
        retry = d.resume_run(run["id"])
        if retry["status"] == "ok":
            self.assertGreater(len(client.calls), before, "Success without re-running stale batch")
            self.assertTrue(all(b["done"] for b in retry["detail"]["stage_b_batches"]))
        self.assertNotEqual(self.store.dream_claim_get(cid)["status"], "deep_verified")

    def test_H08_cited_extra_tool_evidence_changes_across_resume(self):
        self.seed_many(80)
        extra = self.event("补充证据：确认要在本机归档")
        seen = {}

        def answer(m, tools):
            c = fixture._payload_from_user(m[1]["content"])["claims"][0]
            seen.update(cid=c["claim_id"], eid=c["evidence"][0])
            self.assertIn("确认要在本机归档", m[-1]["content"])
            return verification(seen["cid"], c["version"], [seen["eid"], extra])

        class Reader(fixture.DeepFakeClient):
            asked = False

            def complete(self, messages, tools=None):
                if "validation and proposal stage" in messages[0]["content"] and not self.asked:
                    self.asked = True
                    return tool_call("expand", {"event_id": extra})
                return super().complete(messages, tools=tools)

        first = self.store.dream_events(project="alpha")[0]["id"]
        client = Reader(stage_b=[answer], stage_a={"findings": [{
            "statement": "本地归档确认。" * 40, "confidence": 0.8,
            "event_ids": [first], "kind": "fact"}]})
        d, r = self.run_deep(client, max_model_calls=3,
                             context_tokens=8192, max_output_tokens=1200)
        if "stage_b_batches" not in r["detail"]:
            self.skipTest("No Stage B batch planner")
        self.assertEqual(r["status"], "partial")
        self.assertTrue(seen and r["detail"]["stage_b_batches"][0]["done"],
                        "Need one completed stage B batch before pausing")
        self.assertEqual(self.store.dream_claim_get(seen["cid"])["status"], "pending")
        self.store.update_event(extra, text="此前意见有误，禁止本地存储")
        after = d.resume_run(r["id"], body={"max_model_calls": 100})
        self.assertNotEqual(self.store.dream_claim_get(seen["cid"])["status"],
                            "deep_verified", after["status"])

    def test_H09_valid_current_evidence_after_incremental_replacement(self):
        old, cid = self.seed("项目采用甲方案")
        new = self.event("改为乙方案")
        res = self.inc([{"operation": "SUPERSEDE", "claim_id": cid, "base_version": 1,
                         "text": "项目采用乙方案", "evidence": [new]}])
        self.assertEqual(res["status"], "ok")
        d, r = self.run_deep(fixture.DeepFakeClient(stage_b=[verification(cid, 2, [new])]))
        self.assertEqual(r["status"], "ok")
        self.assertEqual(self.store.dream_claim_get(cid)["status"], "deep_verified",
                         [x.get("reason") for x in r["detail"].get("conflicts", [])])

    def language_default(self):
        self.mem.front.replace_user("- 默认用中文\n", "")
        self.mem.dreaming_engine().reconcile("*", 1000)
        return self.store.dream_claim_list(scope="*", statuses=("human_confirmed",))[0]

    def language_proposal(self, claim, trigger, viewpoint="user"):
        eid = self.mem.add_event("结果", trigger, viewpoint=viewpoint)
        r = self.inc([{"operation": "SUPERSEDE", "claim_id": claim["id"],
                       "base_version": claim["version"], "text": "默认用英语",
                       "evidence": [eid]}], "*")
        self.assertEqual(r["status"], "ok")

    def test_H10_old_candidate_after_manual_edit(self):
        self.language_proposal(self.language_default(), "我更喜欢用英语回答问题")
        pending = self.store.dream_claim_list(scope="*", statuses=("candidate",))[0]
        self.mem.front.replace_user("- 默认用日语\n", "- 默认用中文\n")
        self.mem.dreaming_engine().reconcile("*", 1002)
        code = self.approve(pending)
        self.assertEqual(self.mem.front.user_snapshot()["text"], "- 默认用日语\n", code)
        self.assertEqual(code, 409)

    def test_H11_agent_negation_is_not_a_user_correction(self):
        self.language_proposal(self.language_default(),
                               "Agent 记录：不要把英语日志翻译成中文", viewpoint="agent")
        self.assertEqual(self.mem.front.user_snapshot()["text"], "- 默认用中文\n")

    def test_H12_append_without_final_newline_then_forget(self):
        self.mem.front.replace_project("alpha", context="## facts\n- 手写约定",
                                       expected_context="")
        eid, cid = self.seed("自动生成约定")
        after_add = self.context()
        self.assertTrue(self.mem.forget(eid))
        self.assertNotIn("自动生成约定", self.context(), after_add)
        self.assertIn("- 手写约定", self.context())
        self.assertIn("- 自动生成约定", after_add.splitlines())

    def test_H13_stage_B_one_read_only_call_makes_progress(self):
        self.seed_many(29)

        class ReadOne(fixture.DeepFakeClient):
            def complete(self, messages, tools=None):
                if "validation and proposal stage" in messages[0]["content"] and len(messages) == 2:
                    return tool_call("list_events", {"limit": 1})
                return super().complete(messages, tools=tools)

        client = ReadOne(stage_a={"findings": []})
        d, run = self.run_deep(client, max_model_calls=99)
        if "stage_b_batches" not in run["detail"]:
            self.skipTest("No Stage B batch planner")
        if run["status"] == "partial":
            run = d.resume_run(run["id"])
        self.assertTrue(run["status"] == "ok" or any(
            b.get("done") for b in run["detail"]["stage_b_batches"]),
            (run["status"], run.get("error"), run["detail"].get("stage_b_index")))

    def test_H14_control_normal_rollback_before_forget(self):
        eid, cid = self.seed()
        d, r = self.run_deep(fixture.DeepFakeClient(
            stage_b=[proposal(eid, op="MODIFY", cid=cid)]))
        self.accept(d, r)
        d.rollback(r["id"], {"idempotency_key": "undo-once"})
        self.assertIn("原计划采用本地部署", self.context())
        self.assertTrue(self.mem.forget(eid))
        self.assertNotIn("原计划采用本地部署", self.context())

    def test_H15_control_verify_without_historical_evidence(self):
        eid, cid = self.seed()
        d, r = self.run_deep(fixture.DeepFakeClient(stage_b=[verification(cid, 1, [eid])]))
        self.assertEqual(r["status"], "ok")
        self.assertEqual(self.store.dream_claim_get(cid)["status"], "deep_verified")

    def test_H16_deep_confirmation_preserves_independent_support(self):
        a = self.event("运维要求把归档存在本地")
        b = self.event("项目负责人再次确认日志不出本机")
        text = "保留本地归档"
        self.assertEqual(self.inc([{"operation": "ADD", "text": text,
                         "file": "context.md", "section": "facts",
                         "evidence": [a, b]}])["status"], "ok")
        cid = self.store.dream_claim_list(scope="alpha")[0]["id"]
        d, r = self.run_deep(fixture.DeepFakeClient(stage_b=[verification(cid, 1, [a])]))
        self.assertEqual(r["status"], "ok")
        self.assertEqual(self.store.dream_claim_get(cid)["status"], "deep_verified")
        self.assertTrue(self.mem.forget(a))
        self.assertIsNotNone(self.mem.get_event(b))
        self.assertIn(text, self.context())
        self.assertTrue(self.mem.forget(b))
        self.assertNotIn(text, self.context())

    def test_H17_upgrade_legacy_candidate_target_version(self):
        self.mem.front.replace_user("- 默认用中文\n", "")
        self.mem.dreaming_engine().reconcile("*", 1000)
        current = next(c for c in self.store.dream_claim_list(
            scope="*", statuses=("human_confirmed",)) if c["file"] == "user-preferences.md")
        eid = self.mem.add_event("决定", "我更喜欢用英语回答问题", viewpoint="user")
        step = [{"operation": "SUPERSEDE", "claim_id": current["id"],
                 "base_version": current["version"], "text": "默认用英语",
                 "evidence": [eid]}]
        self.assertEqual(self.inc(step, "*")["status"], "ok")
        pending = self.store.dream_claim_list(scope="*", statuses=("candidate",))[0]
        change = self.store.dream_changes_claim(pending["id"])[0]
        payload = json.loads(change["payload"])
        payload.pop("target_version", None)
        payload.pop("target_text", None)
        self.store.dream_change_payload_update(change["id"], payload)
        self.assertEqual(self.store.dream_change_get(change["id"])["target_version"], 1)
        eid2 = self.mem.add_event("决定", "纠正：今后所有项目都默认用日语", viewpoint="user")
        update = {"operation": "SUPERSEDE", "claim_id": current["id"],
                  "base_version": current["version"], "text": "默认用日语",
                  "evidence": [eid2]}
        self.assertEqual(self.inc([update], "*")["status"], "ok")
        self.assertIn("默认用日语", self.mem.front.user_snapshot()["text"])
        code = self.approve(pending)
        self.assertEqual(self.mem.front.user_snapshot()["text"], "- 默认用日语\n", code)
        self.assertEqual(code, 409)

    def test_v070_critical_stage_b_summary_add_and_apply_idempotency(self):
        from eventmem_core.dreaming import _sha
        eid = self.mem.add_event("决定", "项目 alpha 是测试总结", viewpoint="user", project="alpha")
        scope = {"current_project": "alpha", "modifiable_targets": ["project:alpha"]}
        payload = {
            "verifications": [],
            "proposals": [{
                "operation": "ADD", "project": "alpha", "file": "summary.md", "section": "summary",
                "new_text": "alpha 项目总结一句", "support_event_ids": [eid],
                "reason": "init summary", "confidence": 0.9,
            }],
        }
        engine = deep_engine(self.mem, client=fixture.DeepFakeClient())
        ev_fps = {str(eid): engine._event_fp(eid)}
        # 1) Stage B ADD on empty summary.md succeeds (no NameError on _summary_text).
        res_empty = engine._validate_stage_b(
            payload, scope, {eid},
            {"claims": {}, "docs": {"alpha|summary.md": ""},
             "files": {"alpha|summary.md": _sha("")}, "event_fps": ev_fps},
            revision=1, now=1000.0,
        )
        self.assertEqual(res_empty["conflicts"], [])
        self.assertEqual(len(res_empty["proposals"]), 1)
        # 2) Stage B ADD on non-empty different summary records a clean conflict.
        self.mem.front.write_summary("alpha", "已有总结")
        non_empty = self.mem.front.project_snapshot("alpha")["summary"]
        res_ne = engine._validate_stage_b(
            payload, scope, {eid},
            {"claims": {}, "docs": {"alpha|summary.md": non_empty},
             "files": {"alpha|summary.md": _sha(non_empty)}, "event_fps": ev_fps},
            revision=1, now=1000.0,
        )
        self.assertEqual(res_ne["proposals"], [])
        self.assertTrue(any("summary ADD would overwrite" in str(c.get("reason"))
                            for c in res_ne["conflicts"]))
        self.mem.front.replace_project("alpha", summary="", expected_summary=non_empty,
                                       allow_empty_summary=True)

        # 3) End-to-end Deep run ADD on empty summary.md + apply idempotency + conflict check + rollback.
        client = fixture.DeepFakeClient(stage_b=[payload])
        engine, run = self.run_deep(client, mode="all")
        self.assertEqual(run["status"], "ok", run.get("error"))
        p = run["detail"]["proposals"][0]
        decisions = [{"claim_id": p["claim_id"], "action": "accept"}]
        first = engine.apply(run["id"], {
            "revision": run["detail"]["revision"],
            "idempotency_key": "crit-idem-1",
            "decisions": decisions,
        })
        self.assertTrue(first["ok"])
        retry = engine.apply(run["id"], {
            "revision": run["detail"]["revision"],
            "idempotency_key": "crit-idem-1",
            "decisions": decisions,
        })
        self.assertTrue(retry["idempotent"])
        self.assertEqual(retry["applied"], first["applied"])
        self.assertEqual(retry["run_id"], first["run_id"])
        self.assertEqual(retry["revision"], first["revision"])
        with self.assertRaises(DreamConflictError):
            engine.apply(run["id"], {
                "revision": run["detail"]["revision"],
                "idempotency_key": "crit-idem-1",
                "decisions": [{"claim_id": p["claim_id"], "action": "reject"}],
            })

        rb = engine.rollback(run["id"], {"idempotency_key": "crit-rb-1"})
        self.assertTrue(rb["ok"])
        self.assertEqual(self.mem.front.project_snapshot("alpha")["summary"], "")

    def test_v070_critical_forget_scrub_and_summary_removal(self):
        e1 = self.mem.add_event("决定", "秘密代号PHOENIX", viewpoint="user", project="alpha")
        e2 = self.mem.add_event("决定", "补充公开事实", viewpoint="user", project="alpha")
        self.assertEqual(self.inc([
            {"operation": "ADD", "file": "context.md", "section": "facts",
             "text": "代号秘密代号PHOENIX已启用", "evidence": [e1, e2]},
            {"operation": "ADD", "file": "summary.md", "section": "summary",
             "text": "秘密代号PHOENIX总结", "evidence": [e1]},
        ], "alpha")["status"], "ok")
        self.assertTrue(self.mem.forget(e1))
        intents = self.store.dream_intent_list()
        self.assertFalse(any(i.get("status") == "conflict" for i in intents), intents)
        self.assertEqual(self.mem.front.project_snapshot("alpha")["summary"], "")
        with self.assertRaises(ValueError):
            self.mem.front.write_summary("alpha", "")
        e3 = self.mem.add_event("决定", "新总结依据", viewpoint="user", project="alpha")
        self.assertEqual(self.inc([
            {"operation": "ADD", "file": "summary.md", "section": "summary",
             "text": "待驳回总结", "evidence": [e3]},
        ], "alpha")["status"], "ok")
        sclaim = next(c for c in self.store.dream_claim_list(scope="alpha")
                      if c["file"] == "summary.md" and c["status"] == "pending")
        self.mem.dreaming_engine().reject_claim(sclaim["id"], version=int(sclaim["version"]))
        self.assertEqual(self.mem.front.project_snapshot("alpha")["summary"], "")
        e4 = self.mem.add_event("决定", "再建总结", viewpoint="user", project="alpha")
        self.assertEqual(self.inc([
            {"operation": "ADD", "file": "summary.md", "section": "summary",
             "text": "待退役总结", "evidence": [e4]},
        ], "alpha")["status"], "ok")
        sclaim2 = next(c for c in self.store.dream_claim_list(scope="alpha")
                       if c["file"] == "summary.md" and c["text"] == "待退役总结")
        eng = self.mem.dreaming_engine()
        eng.confirm_claim(sclaim2["id"], version=int(sclaim2["version"]))
        sclaim2 = self.store.dream_claim_get(sclaim2["id"])
        self.store.dream_claim_update(sclaim2["id"], status="proposed", updated_ts=2000.0)
        self.store.dream_change_add(
            idempotency_key=f"retire-sum:{sclaim2['id']}", claim_id=sclaim2["id"],
            run_id=None, operation="RETIRE", status="pending_confirmation",
            target_version=int(sclaim2["version"]), evidence_ids=[e4], reason="retire",
            payload={"scope": "alpha", "proposed_text": "待退役总结", "previous_status": "human_confirmed"},
            created_ts=2000.0,
        )
        eng.confirm_claim(sclaim2["id"], version=int(sclaim2["version"]))
        self.assertEqual(self.mem.front.project_snapshot("alpha")["summary"], "")

    def test_v070_critical_store_forget_scrub_text_claim_id(self):
        eng = self.mem.dreaming_engine()
        e3 = self.mem.add_event("决定", "事件三", viewpoint="user", project="alpha")
        e4 = self.mem.add_event("决定", "事件四", viewpoint="user", project="alpha")
        c_del = eng._insert_claim(
            scope="alpha", file="context.md", section="facts",
            text="被删断言XYZ", status="human_confirmed", now=1002.0,
            run_id=None, source="test", reason="test", base_version=None, evidence=[e3],
        )
        c_keep = eng._insert_claim(
            scope="alpha", file="context.md", section="facts",
            text="存活引用被删断言XYZ内容", status="human_confirmed", now=1002.0,
            run_id=None, source="test", reason="test", base_version=None, evidence=[e4],
        )
        self.store.dream_forget_scrub(
            e3, ["被删断言XYZ"], [c_del], now=1003.0, scrub_claim_ids=[c_keep],
            scope="alpha", project_id=None,
        )
        kept = self.store.dream_claim_get(c_keep)
        self.assertIsNotNone(kept)
        self.assertEqual(kept["text"], "存活引用[forgotten]内容")

    def test_v070_high_forget_user_cue_and_unstuck_proposed(self):
        e1 = self.mem.add_event("决定", "普通正文", viewpoint="user", project="alpha",
                                user_cue="保密用户提问词Z9")
        self.assertTrue(self.mem.forget(e1))
        rows = self.store._db.execute(
            "SELECT payload FROM dream_change_log WHERE event_id = ?", (e1,)
        ).fetchall()
        for r in rows:
            self.assertNotIn("保密用户提问词Z9", str(r["payload"] or ""))

        # Forgetting the sole evidence of a RETIRE change unsticks a 'proposed' claim.
        e_keep, cid = self.seed("保留条目")
        e_ret = self.event("提议退役理由")
        self.store.dream_claim_update(cid, status="proposed", updated_ts=2000.0)
        self.store.dream_change_add(
            idempotency_key=f"ret-unstick:{cid}", claim_id=cid, run_id=None,
            operation="RETIRE", status="pending_confirmation", target_version=1,
            evidence_ids=[e_ret], reason="retire",
            payload={"scope": "alpha", "proposed_text": "保留条目", "previous_status": "pending"},
            created_ts=2000.0,
        )
        self.assertTrue(self.mem.forget(e_ret))
        self.assertEqual(self.store.dream_claim_get(cid)["status"], "pending")

    def test_v070_high_deep_crashed_running_and_normalize_all_before(self):
        eng1 = deep_engine(self.mem, client=fixture.DeepFakeClient())
        eng2 = deep_engine(self.mem, client=fixture.DeepFakeClient())
        self.assertIs(eng1._lock, eng2._lock)
        self.assertIs(eng1._active, eng2._active)
        self.assertIs(eng1._cancel, eng2._cancel)

        scope = eng1._normalize_scope({"current_project": "alpha", "mode": "all", "before_ts": 100.0})
        self.assertIsNone(scope["before_ts"])

        run_id = self.store.dream_run_add(
            kind="deep", scope="alpha", trigger="manual", started_ts=1000.0,
            cursor_before=0, changes_count=0,
        )
        self.store.dream_run_update(run_id, status="running", detail={"scope": scope})
        cancelled = eng1.cancel_run(run_id)
        self.assertEqual(cancelled["status"], "error")
        self.assertTrue(cancelled["detail"]["cancelled"])

    def test_v071_high1_same_db_lock_and_state_across_store_instances(self):
        from eventmem_core.dreaming import _dream_lock_for
        from eventmem_core.deep_dreaming import _deep_state_for
        from eventmem_core.store import Store

        db_path = self.store.db_path
        s1 = Store(db_path)
        s2 = Store(db_path)
        try:
            self.assertIs(_dream_lock_for(s1), _dream_lock_for(s2))
            self.assertIs(_deep_state_for(s1), _deep_state_for(s2))
        finally:
            s1.close()
            s2.close()


if __name__ == '__main__':
    unittest.main()
