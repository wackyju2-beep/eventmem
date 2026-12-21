"""Regression coverage for the EventMem Dreaming review (f179e33 fixes).

Run with the repository test suite or directly:
    python3 -m unittest tests.test_dreaming_review_regression -v

Only synthetic events, temporary databases and scripted completions are used; no real
memory database or paid model endpoint is touched. Test 20 skips when FastAPI is absent.
"""
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root / 'core'), str(root / 'tests')]
import test_dreaming_m2 as fixture
from eventmem_core.deep_dreaming import deep_engine, DreamConflictError
from eventmem_core.dreaming import DreamValidationError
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
        run = engine.create_run({'current_project': 'alpha', 'context_tokens': 4096,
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
        start = js.index('function renderDreamClaims()')
        stop = js.index('async function refreshArchiveDataOnly()', start)
        harness = r"""
        const posts = [], notices = [];
        const dreamClaims = [{id: "example", status: "pending", scope: "alpha",
            version: 7, file: "context.md", text: "发布目标为 B"}];
        const dreamClaimsError = "", t = x => x, esc = String;
        const dreamClaimStatusTone = String, dreamClaimStatusLabel = String;
        const window = {confirm: () => true};
        const btn = {dataset:{claimAction:"confirm"}};
        const row = {dataset:{claimId:"example",claimVersion:"7",version:"7"},
                     querySelectorAll: () => [btn]};
        const list = {querySelectorAll: () => [row]};
        const dreamClaimContainers = () => [list];
        const toast = value => notices.push(value);
        const api = async (path, body) => posts.push([path,body]);
        const refreshDreamClaims = () => {}, refreshDreamRuns = () => {};
        const refreshArchiveDataOnly = () => {}, refreshDreamingOps = () => {};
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


if __name__ == '__main__':
    unittest.main()
