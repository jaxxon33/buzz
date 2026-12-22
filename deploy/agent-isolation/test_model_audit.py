"""The audit must flag a wrong model and stay quiet about everything else."""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

import model_audit

GROK = 'grok-4.7[context=256k,reasoning_effort=high,fast=true]'


class SameModel(unittest.TestCase):
    def test_accepts_the_spellings_each_cli_logs(self):
        for wanted, ran in [
            ('opus', 'claude-opus-5-6'),
            ('haiku', 'claude-haiku-4-5-20251001'),
            ('claude-opus-5-6', 'claude-opus-5-6'),
            ('claude-haiku-4-5', 'claude-haiku-4-5-20251001'),
            ('gpt-6.3-astra', 'gpt-6.3-astra'),
            ('gemini-4-neon-high', 'gemini-4-neon-high'),
            (GROK, 'grok-4.7-high-fast'),
            ('claude-fable-5-2[context=300k,effort=high,fast=false]', 'claude-fable-5-2-high'),
        ]:
            self.assertTrue(model_audit.same_model(wanted, ran), (wanted, ran))

    def test_rejects_another_model_version_effort_or_speed(self):
        for wanted, ran in [
            ('opus', 'claude-sonnet-5-6'),
            ('claude-opus-5-6', 'claude-sonnet-5-6'),
            ('claude-opus-5-6', 'claude-opus-5-5'),
            ('gpt-5', 'gpt-5-mini'),
            ('gemini-4-neon-high', 'gemini-4-neon-low'),
            (GROK, 'grok-4.6-high-fast'),
            (GROK, 'grok-4.7-low-fast'),
            (GROK, 'grok-4.7-high'),
            ('opus', ''),
        ]:
            self.assertFalse(model_audit.same_model(wanted, ran), (wanted, ran))


class Judge(unittest.TestCase):
    def test_reports_the_december_fault(self):
        problems, _ = model_audit.judge('claude', {'BUZZ_ACP_MODEL': 'claude-opus-5-6'},
                                        [['claude-sonnet-5-6', 'medium', 12]])
        self.assertEqual(problems, ['is set to claude-opus-5-6 but ran claude-sonnet-5-6 (12 replies)'])

    def test_reports_wrong_effort(self):
        env = {'BUZZ_ACP_MODEL': 'opus', 'BUZZ_ACP_EFFORT_LEVEL': 'high'}
        self.assertEqual(model_audit.judge('claude', env, [['claude-opus-5-6', 'high', 3]])[0], [])
        problems, _ = model_audit.judge('claude', env, [['claude-opus-5-6', 'medium', 3]])
        self.assertEqual(problems, ['is set to high effort but ran at medium (3 replies)'])

    def test_missing_evidence_is_not_a_problem_but_a_missing_setting_is(self):
        self.assertEqual(model_audit.judge('claude', {'BUZZ_ACP_MODEL': 'opus'}, [])[0], [])
        self.assertEqual(model_audit.judge('buzz-agent', {'BUZZ_AGENT_MODEL': 'x'}, [])[0], [])
        self.assertEqual(model_audit.judge('codex', {}, [], ['gpt-6-luna', 'medium'])[0], [])
        self.assertEqual(len(model_audit.judge('codex', {}, [])[0]), 1)


class Collect(unittest.TestCase):
    """The in-container reader, run against made-up homes."""

    def collect(self, family, files, since=0):
        with tempfile.TemporaryDirectory() as home:
            for name, content in files.items():
                path = Path(home, name)
                path.parent.mkdir(parents=True, exist_ok=True)
                if isinstance(content, tuple):
                    self.cursor_store(path, *content)
                    continue
                path.write_text(content if isinstance(content, str)
                                else ''.join(json.dumps(line) + '\n' for line in content))
            out = subprocess.run([sys.executable, '-', family, str(since)], input=model_audit.COLLECT,
                                 env={'HOME': home}, capture_output=True, text=True, check=True)
        return json.loads(out.stdout)

    @staticmethod
    def cursor_store(path, created, items):
        db = sqlite3.connect(path)
        db.execute('CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB)')
        db.execute('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)')
        if created is not None:
            db.execute('INSERT INTO meta VALUES (0, ?)', (json.dumps({'createdAt': created * 1000}).encode().hex(),))
        for index, item in enumerate(items):
            data = item if isinstance(item, bytes) else json.dumps(item).encode()
            db.execute('INSERT INTO blobs VALUES (?, ?)', (f'{99 - index}', data))
        db.commit()
        db.close()

    def test_cursor_reads_reply_metadata_only(self):
        def reply(model):
            return {'role': 'assistant', 'content': [
                {'type': 'tool-call', 'providerOptions': {'cursor': {'modelName': model}}}]}
        quoted = {'role': 'tool', 'content': [{'text': '"modelName":"gpt-9"', 'modelName': 'gpt-9'}]}
        said = {'role': 'assistant', 'content': [{'type': 'text', 'text': '"modelName":"gpt-9"'}]}
        found = self.collect('cursor', {
            '.cursor/acp-sessions/new/store.db': (2000, [
                quoted, said, b'\x0a\xff"modelName":"gpt-9"', reply('grok-4.7-high-fast'), reply('grok-4.7-high-fast')]),
            '.cursor/acp-sessions/older/store.db': (500, [reply('grok-4.6-high-fast'), reply('grok-4.7-low-fast')]),
            '.cursor/acp-sessions/empty/store.db': (None, []),
        }, since=1000)
        self.assertEqual(sorted(found['runs']), [['grok-4.7-high-fast', None, 2], ['grok-4.7-low-fast', None, 1]])

    def test_claude_ignores_probes_subagents_and_old_turns(self):
        def turn(model, when='2026-12-22T10:00:00Z', **extra):
            return {'type': 'assistant', 'timestamp': when, 'effort': 'high', 'entrypoint': 'sdk-ts',
                    'message': {'model': model}, **extra}
        found = self.collect('claude', {'.claude/projects/p/s.jsonl': [
            turn('claude-opus-5-6'), turn('claude-haiku-5-5', entrypoint='sdk-cli'),
            turn('claude-sonnet-5-6', isSidechain=True), turn('<synthetic>'),
            turn('claude-opus-5-5', when='2026-12-20T10:00:00Z')]}, since=1797900000)
        self.assertEqual(found['runs'], [['claude-opus-5-6', 'high', 1]])

    def test_codex_ignores_automatic_reviews_and_reads_its_own_setting(self):
        def session(source, model, effort):
            return [{'type': 'session_meta', 'payload': {'originator': 'buzz-acp', 'source': source}},
                    {'type': 'turn_context', 'timestamp': '2026-12-22T10:00:00Z',
                     'payload': {'model': model, 'effort': effort}}]
        found = self.collect('codex', {
            '.codex/config.toml': 'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "high"\n[x]\nmodel = "no"\n',
            '.codex/sessions/a.jsonl': session('vscode', 'gpt-6.3-astra', 'high'),
            '.codex/sessions/b.jsonl': session({'subagent': {'other': 'guardian'}}, 'codex-auto-review', 'low')})
        self.assertEqual(found, {'runs': [['gpt-6.3-astra', 'high', 1]], 'configured': ['gpt-6.3-astra', 'high']})

    def test_agy_counts_only_sessions_buzz_opened(self):
        ours, helper = '0' * 8 + '-0000-0000-0000-' + '0' * 12, '1' * 8 + '-1111-1111-1111-' + '1' * 12
        def reply(model):
            return [{'type': 'PLANNER_RESPONSE', 'model': model, 'created_at': '2026-12-22T10:00:00Z'}]
        found = self.collect('agy', {
            '.gemini/log/acp-server-1.log': f'Sending user message to conversation {ours}\n',
            f'.gemini/brain/{ours}/.system_generated/logs/transcript.jsonl': reply('gemini-4-neon-high'),
            f'.gemini/brain/{helper}/.system_generated/logs/transcript.jsonl': reply('gemini-4-hydrogen')})
        self.assertEqual(found['runs'], [['gemini-4-neon-high', None, 1]])


if __name__ == '__main__':
    unittest.main()
