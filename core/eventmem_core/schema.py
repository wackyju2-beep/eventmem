"""eventmem schema: DDL + idempotent bootstrap.


Notes:

* ``events.vec`` is a raw ``float32`` BLOB (512 dims in production, unconstrained here so tests can
  store whatever they like).
* ``event_projects`` has a *partial* unique index on ``event_id WHERE is_primary = 1``: at most one
  primary project per event, any number of secondary ones.
* The FTS5 table is external-content (``content='events'``) and kept in sync by triggers, so
  ``events`` stays the single source of truth and ``forget`` removes the lexical trace too.
* ``tokenize='trigram'`` is the only tokenizer that gives substring search over Chinese without a
  dictionary: ``unicode61`` treats a whole CJK run as one token, so ``系统盘`` inside
  ``作系统盘，原`` would never match. The price is a 3-character floor (see ``store.fts_search``,
  which falls back to LIKE below it).
* ``artifacts_fts`` mirrors ``artifacts.text`` for the same reason: design §6 has the lexical arm
  cover events *and* artifacts, and a command/error code lives in the artifact, not the event
  sentence.
"""

from __future__ import annotations

import json
import sqlite3

SCHEMA_VERSION = 17

# ``PRAGMA`` statements are deliberately absent: journal_mode / foreign_keys are no-ops inside a
# transaction, and executescript() commits whatever is pending. ensure_schema() sets them first.
DDL = """
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 项目：由人命名，模型只能选不能造
CREATE TABLE IF NOT EXISTS projects (
  id         INTEGER PRIMARY KEY,
  name       TEXT UNIQUE NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',   -- active / archived
  created_ts REAL NOT NULL
);

-- 会话粘性：说一次项目名，整段会话默认归属
CREATE TABLE IF NOT EXISTS session_project (
  session_id TEXT PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id),
  ts         REAL NOT NULL
);

-- 大块原文：命令、配置、日志、代码，不压缩
CREATE TABLE IF NOT EXISTS artifacts (
  id      INTEGER PRIMARY KEY,
  sha     TEXT UNIQUE NOT NULL,
  kind    TEXT NOT NULL,
  text    TEXT NOT NULL,
  src_msg INTEGER
);

-- 事件
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         REAL NOT NULL,
  kind       TEXT NOT NULL,                     -- 决定 / 尝试 / 结果 / 变更 / 教训
  text       TEXT NOT NULL,                     -- ≤120 字，第一人称
  project_id INTEGER REFERENCES projects(id),   -- 主项目，NULL = 未归类
  art_id     INTEGER REFERENCES artifacts(id),
  art_path   TEXT,                              -- artifact 的源文件路径（v7）：同一份文件的多次改动靠它连边
  src_msg    INTEGER,
  session    TEXT,
  agent      TEXT,                              -- 哪个宿主写的（hermes / dsh …），NULL = v11 之前的老事件
  vec        BLOB,                              -- float32 向量，512 维
  edited_ts  REAL,                              -- 非 NULL = 人工在可视化界面改过（彩虹高光）
  viewpoint  TEXT NOT NULL DEFAULT 'unknown',  -- v13：user / agent / joint / observed / unknown
  user_cue   TEXT                               -- v17：一句话概括用户本轮核心诉求/问题（可空）
);

-- 多对多：一个事件可以同时属于两个项目
CREATE TABLE IF NOT EXISTS event_projects (
  event_id   INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, project_id)
);

-- 关系：只由 Jev 或写事件时的模型写入；src 是后来的事件，dst 是被关联的旧事件
-- probs：这条边所属那一问的原始概率分布（JSON，axis 4 项 / detail 3 项，含「都不是」），
--        用来以后调 margin 时不必重跑模型（设计 §5，v5）。
CREATE TABLE IF NOT EXISTS edges (
  src        INTEGER NOT NULL,
  dst        INTEGER NOT NULL,
  rel        TEXT NOT NULL,                     -- 改变 / 否定 / 重复 / 因为 / 细化
  conf       REAL NOT NULL,
  decided_by TEXT NOT NULL,                     -- llm_batch / jev / human
  cross      INTEGER NOT NULL DEFAULT 0,
  probs      TEXT,
  edited_ts  REAL,                              -- 非 NULL = 人工在可视化界面改过（彩虹高光）
  backend    TEXT NOT NULL DEFAULT '',          -- v8：哪个决策后端判的（pack 名 / default）
  PRIMARY KEY (src, dst, rel)
);

-- 判定记录：worker 对每一对**实际问过模型**的事件都写一行，不管最后有没有连边。
-- 可视化里「算过但没连上」的灰线就是 pair_evals 里没有对应 edges 的那些对；
-- axis/detail 两问的原始分布都存下来，点开灰线也能看到概率（v6）。
CREATE TABLE IF NOT EXISTS pair_evals (
  src          INTEGER NOT NULL,
  dst          INTEGER NOT NULL,
  axis_probs   TEXT,                            -- 4 项（含「都不是」）
  detail_probs TEXT,                            -- 3 项；「重复」抑制时为 NULL
  axis_label   TEXT,                            -- 过了 margin 的真实标签，否则 NULL
  detail_label TEXT,
  ts           REAL NOT NULL,
  PRIMARY KEY (src, dst)
);

-- Explicit manual edge deletions; missing rows cannot prove legacy intent.
CREATE TABLE IF NOT EXISTS edge_deletions (
  src INTEGER NOT NULL,
  dst INTEGER NOT NULL,
  rel TEXT NOT NULL,
  ts REAL NOT NULL,
  PRIMARY KEY (src, dst, rel)
);

CREATE TRIGGER IF NOT EXISTS edge_deletions_block_jev BEFORE INSERT ON edges
WHEN NEW.decided_by = 'jev' AND EXISTS (
  SELECT 1 FROM edge_deletions WHERE src = NEW.src AND dst = NEW.dst
)
BEGIN
  SELECT RAISE(IGNORE);
END;

-- 被拖动/被拉开的原子位置。格子布局是确定性的，这张表只记住「人把它放到了哪」，
-- 所以没有它图谱照样能画，有它刷新之后才不会立刻弹回格子（v12）。
CREATE TABLE IF NOT EXISTS atom_pos (
  id         INTEGER PRIMARY KEY,
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  z          REAL NOT NULL,
  updated_ts REAL NOT NULL
);

-- 回合末抽取失败（v10）。抽取模型调用失败或输出不可解析时**不写记忆**：一段没有结论的
-- 对话不该变成一条记忆，失败本身才是要让人看见的东西，所以只留一行警告给控制台。
CREATE TABLE IF NOT EXISTS extract_failures (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      REAL NOT NULL,
  session TEXT,
  reason  TEXT NOT NULL,                        -- call_failed / unparsable
  detail  TEXT
);

-- 墓碑：只有 id + 内容哈希，永不含文本（设计文档 §8）
CREATE TABLE IF NOT EXISTS tombstones (
  id  INTEGER PRIMARY KEY,
  sha TEXT NOT NULL,
  ts  REAL NOT NULL
);

-- v13 Dreaming M1 ---------------------------------------------------------
-- 单调变更游标：事件/项目归属/关系新增、修改、删除都写一行；任何删除或改字段都不能只靠
-- events 的 last_event_id 表达。seq 只增不减，项目进度按 seq 推进。
CREATE TABLE IF NOT EXISTS dream_change_log (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         REAL NOT NULL,
  kind       TEXT NOT NULL,                     -- event_add/event_edit/event_forget/project_assign/edge_insert/edge_update/edge_delete
  event_id   INTEGER,
  project_id INTEGER,
  payload    TEXT
);

CREATE TABLE IF NOT EXISTS dream_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  kind           TEXT NOT NULL DEFAULT 'incremental',  -- incremental / deep (v14)
  started_ts     REAL NOT NULL,
  finished_ts    REAL,
  status         TEXT NOT NULL,                 -- running/ok/skipped/error/conflict
  trigger        TEXT NOT NULL DEFAULT '',
  scope          TEXT NOT NULL DEFAULT '',
  cursor_before  INTEGER NOT NULL DEFAULT 0,
  cursor_after   INTEGER NOT NULL DEFAULT 0,
  changes_count  INTEGER NOT NULL DEFAULT 0,
  model_calls    INTEGER NOT NULL DEFAULT 0,
  tool_calls     INTEGER NOT NULL DEFAULT 0,
  intent_count   INTEGER NOT NULL DEFAULT 0,
  applied_count  INTEGER NOT NULL DEFAULT 0,
  error          TEXT NOT NULL DEFAULT '',
  detail         TEXT
);

CREATE TABLE IF NOT EXISTS dream_progress (
  scope         TEXT PRIMARY KEY,               -- 项目名，或 *（未归类/全局）
  cursor        INTEGER NOT NULL DEFAULT 0,
  pending_since REAL,
  last_run_ts   REAL,
  updated_ts    REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS dream_claims (
  id            TEXT PRIMARY KEY,
  scope         TEXT NOT NULL,
  project       TEXT,
  file          TEXT NOT NULL,                  -- summary.md / context.md / user-preferences.md
  section       TEXT NOT NULL DEFAULT '',
  text          TEXT NOT NULL,
  text_sha      TEXT NOT NULL,
  status        TEXT NOT NULL,                  -- pending/human_confirmed/deep_verified/candidate/proposed/detached
  version       INTEGER NOT NULL DEFAULT 1,
  created_ts    REAL NOT NULL,
  updated_ts    REAL NOT NULL,
  confirmed_ts  REAL,
  detached_ts   REAL,
  last_run_id   INTEGER,
  source        TEXT NOT NULL DEFAULT '',
  conversation  TEXT
);

CREATE TABLE IF NOT EXISTS dream_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id    TEXT NOT NULL,
  version     INTEGER NOT NULL,
  text        TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_ts  REAL NOT NULL,
  run_id      INTEGER,
  reason      TEXT NOT NULL DEFAULT '',
  base_version INTEGER,
  evidence    TEXT,
  ever_live   INTEGER NOT NULL DEFAULT 1,       -- v16：这个版本是否真的生效过
  invalidated INTEGER NOT NULL DEFAULT 0,       -- v16：失去全部有效依据后不可恢复
  UNIQUE(claim_id, version)
);

-- 事件 ID → 认知版本 的反查索引，同时是证据去重表。
CREATE TABLE IF NOT EXISTS dream_evidence (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id     TEXT NOT NULL,
  claim_version INTEGER NOT NULL,
  event_id     INTEGER NOT NULL,
  run_id       INTEGER,
  ts           REAL NOT NULL,
  relation     TEXT NOT NULL DEFAULT 'support',
  UNIQUE(claim_id, event_id)
);

-- 待确认/拒绝记录与幂等键。RETIRE 和受限覆写提案都落在这里，绝不静默删正文。
CREATE TABLE IF NOT EXISTS dream_changes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT UNIQUE NOT NULL,
  claim_id        TEXT,
  run_id          INTEGER,
  operation       TEXT NOT NULL,
  status          TEXT NOT NULL,                -- pending_confirmation/applied/rejected
  target_version  INTEGER,
  evidence_ids    TEXT,
  reason          TEXT NOT NULL DEFAULT '',
  payload         TEXT,
  created_ts      REAL NOT NULL,
  resolved_ts     REAL
);

-- v15 M3 崩溃恢复：先持久化写入意图，再原子替换 Markdown，最后在同一个 SQLite 事务里提交
-- 元数据并把意图标成 committed。重启时按 before/after 指纹判断是续写、确认完成还是冲突。
CREATE TABLE IF NOT EXISTS dream_write_intents (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         REAL NOT NULL,
  updated_ts REAL NOT NULL,
  kind       TEXT NOT NULL,                     -- incremental/deep_apply/deep_rollback/confirm/restore/forget
  status     TEXT NOT NULL,                     -- pending/committed/conflict
  scope      TEXT NOT NULL DEFAULT '',
  run_id     INTEGER,
  claim_id   TEXT,
  files      TEXT NOT NULL,                     -- JSON [{scope,file,before,after}]
  plan       TEXT NOT NULL,                     -- JSON 高层数据库操作，幂等重放
  result     TEXT,
  error      TEXT NOT NULL DEFAULT ''
);

-- 回合级待补（v3）已废弃（v5 改为回合末 auxiliary LLM 抽取）；老库重开时清掉这张表。
DROP TABLE IF EXISTS pending_turns;

CREATE INDEX IF NOT EXISTS idx_events_ts      ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session, ts);
CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id);
CREATE INDEX IF NOT EXISTS idx_events_art     ON events(art_id);
CREATE INDEX IF NOT EXISTS idx_ep_project     ON event_projects(project_id);
CREATE INDEX IF NOT EXISTS idx_edges_dst      ON edges(dst);
CREATE INDEX IF NOT EXISTS idx_edges_src      ON edges(src);
CREATE INDEX IF NOT EXISTS idx_pair_evals_dst ON pair_evals(dst);
CREATE INDEX IF NOT EXISTS idx_extract_failures_ts ON extract_failures(ts);
CREATE INDEX IF NOT EXISTS idx_dream_change_log_project ON dream_change_log(project_id, seq);
CREATE INDEX IF NOT EXISTS idx_dream_claims_scope ON dream_claims(scope, file);
CREATE INDEX IF NOT EXISTS idx_dream_claims_status ON dream_claims(status);
CREATE INDEX IF NOT EXISTS idx_dream_evidence_event ON dream_evidence(event_id);
CREATE INDEX IF NOT EXISTS idx_dream_evidence_claim ON dream_evidence(claim_id, claim_version);
CREATE INDEX IF NOT EXISTS idx_dream_changes_claim ON dream_changes(claim_id, status);
CREATE INDEX IF NOT EXISTS idx_dream_write_intents_status ON dream_write_intents(status, id);


-- 每个事件最多一个主项目
CREATE UNIQUE INDEX IF NOT EXISTS idx_ep_primary
  ON event_projects(event_id) WHERE is_primary = 1;

-- 词法臂：中文靠 trigram 子串匹配（见模块 docstring）
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
  text,
  user_cue,
  content='events',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS events_fts_ai AFTER INSERT ON events BEGIN
  INSERT INTO events_fts(rowid, text, user_cue) VALUES (new.id, new.text, new.user_cue);
END;

CREATE TRIGGER IF NOT EXISTS events_fts_ad AFTER DELETE ON events BEGIN
  INSERT INTO events_fts(events_fts, rowid, text, user_cue) VALUES ('delete', old.id, old.text, old.user_cue);
END;

CREATE TRIGGER IF NOT EXISTS events_fts_au AFTER UPDATE OF text, user_cue ON events BEGIN
  INSERT INTO events_fts(events_fts, rowid, text, user_cue) VALUES ('delete', old.id, old.text, old.user_cue);
  INSERT INTO events_fts(rowid, text, user_cue) VALUES (new.id, new.text, new.user_cue);
END;

-- 词法臂第二张表：artifact 全文。命令、配置、日志、报错码只在 artifact 里，事件正文
-- 往往一个字都不含；只索引 events 会让「按命令找那次训练」永远查不到（设计 §6）。
CREATE VIRTUAL TABLE IF NOT EXISTS artifacts_fts USING fts5(
  text,
  content='artifacts',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS artifacts_fts_ai AFTER INSERT ON artifacts BEGIN
  INSERT INTO artifacts_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE TRIGGER IF NOT EXISTS artifacts_fts_ad AFTER DELETE ON artifacts BEGIN
  INSERT INTO artifacts_fts(artifacts_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;

CREATE TRIGGER IF NOT EXISTS artifacts_fts_au AFTER UPDATE OF text ON artifacts BEGIN
  INSERT INTO artifacts_fts(artifacts_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO artifacts_fts(rowid, text) VALUES (new.id, new.text);
END;
"""

DREAM_TRIGGERS = """
CREATE TRIGGER IF NOT EXISTS dream_events_ai AFTER INSERT ON events BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(new.ts, 'event_add', new.id, new.project_id,
         json_object('kind', new.kind, 'text', new.text, 'viewpoint', new.viewpoint, 'user_cue', new.user_cue));
END;

CREATE TRIGGER IF NOT EXISTS dream_events_au AFTER UPDATE OF text, kind, project_id, viewpoint, user_cue ON events BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(COALESCE(new.edited_ts, CAST(strftime('%s','now') AS REAL)), 'event_edit', new.id, new.project_id,
         json_object('kind', new.kind, 'text', new.text, 'viewpoint', new.viewpoint, 'user_cue', new.user_cue));
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  SELECT COALESCE(new.edited_ts, CAST(strftime('%s','now') AS REAL)), 'event_edit', new.id, old.project_id,
         json_object('kind', new.kind, 'text', new.text, 'viewpoint', new.viewpoint, 'user_cue', new.user_cue, 'moved_out', 1)
  WHERE old.project_id IS NOT new.project_id;
END;

CREATE TRIGGER IF NOT EXISTS dream_events_ad AFTER DELETE ON events BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(CAST(strftime('%s','now') AS REAL), 'event_forget', old.id, old.project_id,
         json_object('kind', old.kind));
END;

CREATE TRIGGER IF NOT EXISTS dream_ep_ai AFTER INSERT ON event_projects BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(CAST(strftime('%s','now') AS REAL), 'project_assign', new.event_id, new.project_id,
         json_object('primary', new.is_primary));
END;

CREATE TRIGGER IF NOT EXISTS dream_ep_au AFTER UPDATE ON event_projects BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(CAST(strftime('%s','now') AS REAL), 'project_assign', new.event_id, new.project_id,
         json_object('primary', new.is_primary));
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  SELECT CAST(strftime('%s','now') AS REAL), 'project_assign', old.event_id, old.project_id,
         json_object('primary', old.is_primary, 'removed', 1)
  WHERE old.project_id IS NOT new.project_id;
END;

CREATE TRIGGER IF NOT EXISTS dream_ep_ad AFTER DELETE ON event_projects BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  VALUES(CAST(strftime('%s','now') AS REAL), 'project_assign', old.event_id, old.project_id,
         json_object('removed', 1));
END;

CREATE TRIGGER IF NOT EXISTS dream_edges_ai AFTER INSERT ON edges BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  SELECT CAST(strftime('%s','now') AS REAL), 'edge_insert', e.event_id, e.project_id,
         json_object('src', new.src, 'dst', new.dst, 'rel', new.rel, 'decided_by', new.decided_by)
  FROM (
    SELECT id AS event_id, project_id FROM events WHERE id IN (new.src, new.dst)
    UNION
    SELECT event_id, project_id FROM event_projects WHERE event_id IN (new.src, new.dst)
  ) AS e;
END;

CREATE TRIGGER IF NOT EXISTS dream_edges_au AFTER UPDATE ON edges BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  SELECT CAST(strftime('%s','now') AS REAL), 'edge_update', e.event_id, e.project_id,
         json_object('src', new.src, 'dst', new.dst, 'rel', new.rel, 'decided_by', new.decided_by)
  FROM (
    SELECT id AS event_id, project_id FROM events WHERE id IN (new.src, new.dst)
    UNION
    SELECT event_id, project_id FROM event_projects WHERE event_id IN (new.src, new.dst)
  ) AS e;
END;

CREATE TRIGGER IF NOT EXISTS dream_edges_ad AFTER DELETE ON edges BEGIN
  INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload)
  SELECT CAST(strftime('%s','now') AS REAL), 'edge_delete', e.event_id, e.project_id,
         json_object('src', old.src, 'dst', old.dst, 'rel', old.rel)
  FROM (
    SELECT id AS event_id, project_id FROM events WHERE id IN (old.src, old.dst)
    UNION
    SELECT event_id, project_id FROM event_projects WHERE event_id IN (old.src, old.dst)
  ) AS e;
END;
"""


def ensure_schema(conn: sqlite3.Connection) -> None:
    """Create/upgrade the schema. Safe to call on every connection open.

    Sets WAL + foreign_keys (both per-connection), applies the DDL, records the version in
    ``meta``, and rebuilds a lexical index once if it is empty while its content table has
    rows (a database written before that FTS table landed).
    """
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")

    conn.executescript(DDL)

    # v5: ``edges.probs``. ``CREATE TABLE IF NOT EXISTS`` never adds a column to an existing
    # table, so a v4 database needs the explicit ALTER (the column keeps its NULL for old rows).
    edge_cols = {row[1] for row in conn.execute("PRAGMA table_info(edges)")}
    if "probs" not in edge_cols:
        conn.execute("ALTER TABLE edges ADD COLUMN probs TEXT")

    # v6: 人工编辑时间戳（可视化界面）。没有它就只能知道「改过」而不能显示在图上。
    event_cols = {row[1] for row in conn.execute("PRAGMA table_info(events)")}
    if "edited_ts" not in event_cols:
        conn.execute("ALTER TABLE events ADD COLUMN edited_ts REAL")
    if "edited_ts" not in edge_cols:
        conn.execute("ALTER TABLE edges ADD COLUMN edited_ts REAL")

    # v7: artifact 的源文件路径。``sha`` 是内容地址——内容一改 id 就换，同一份配置文件
    # 改三次会是三个 sha；「路径」才是文件的身份，Tier-2 的 artifact 腿靠它才连得上。
    if "art_path" not in event_cols:
        conn.execute("ALTER TABLE events ADD COLUMN art_path TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_events_art_path ON events(art_path)")

    # v8: 这条边是哪个决策后端判的。换后端（云端 Jev / 本地 4B / LM Studio）后 probs 的
    # 分布形状不同，重算 margin 时必须知道来源；decided_by 仍然只回答「谁算的」。
    if "backend" not in edge_cols:
        conn.execute("ALTER TABLE edges ADD COLUMN backend TEXT NOT NULL DEFAULT ''")

    # v11: 这条事件是哪个宿主写的。两个 agent 共用一个库时，召回/图谱才能回答「这是谁记的」；
    # NULL = 拆分前的老事件（不猜、不回填——同一个 session 也可以来自任何宿主）。
    if "agent" not in event_cols:
        conn.execute("ALTER TABLE events ADD COLUMN agent TEXT")

    # v13: 观点归属。旧事件不猜，统一 unknown；turn-end 抽取 prompt 本阶段不动。
    if "viewpoint" not in event_cols:
        conn.execute("ALTER TABLE events ADD COLUMN viewpoint TEXT NOT NULL DEFAULT 'unknown'")

    # v14: M2 Deep Dreaming 与 Incremental 共用运行历史表；旧行都是增量运行。
    run_cols = {row[1] for row in conn.execute("PRAGMA table_info(dream_runs)")}
    if "kind" not in run_cols:
        conn.execute("ALTER TABLE dream_runs ADD COLUMN kind TEXT NOT NULL DEFAULT 'incremental'")
    claim_cols = {row[1] for row in conn.execute("PRAGMA table_info(dream_claims)")}
    if "conversation" not in claim_cols:
        conn.execute("ALTER TABLE dream_claims ADD COLUMN conversation TEXT")
    # v16: 版本是否曾生效、是否因遗忘失效。旧版本默认都生效过；从未生效的 candidate
    # （Deep 提案）标成 ever_live=0，避免 restore 把它写回正文。
    ver_cols = {row[1] for row in conn.execute("PRAGMA table_info(dream_versions)")}
    if "ever_live" not in ver_cols:
        conn.execute(
            "ALTER TABLE dream_versions ADD COLUMN ever_live INTEGER NOT NULL DEFAULT 1"
        )
        conn.execute(
            "UPDATE dream_versions SET ever_live = 0 WHERE status = 'candidate'"
        )
    if "invalidated" not in ver_cols:
        conn.execute(
            "ALTER TABLE dream_versions ADD COLUMN invalidated INTEGER NOT NULL DEFAULT 0"
        )
    meta_ver_row = conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()
    try:
        stored_version = int(meta_ver_row[0]) if meta_ver_row is not None else 0
    except (TypeError, ValueError):
        stored_version = 0

    # v16 repair: older confirmations created a new same-text version without copying
    # the prior version's evidence.  Backfill only from an exact same-text prior
    # version and only for still-existing events; untraceable rows stay untouched.
    if stored_version < SCHEMA_VERSION:
        try:
            claim_rows = conn.execute("SELECT id, version FROM dream_claims").fetchall()
        except sqlite3.Error:
            claim_rows = []
    else:
        claim_rows = []
    for crow in claim_rows:
        cid = str(crow[0])
        versions = [dict(r) for r in conn.execute(
            "SELECT id, version, text, status, evidence, ever_live, invalidated, created_ts "
            "FROM dream_versions WHERE claim_id = ? ORDER BY version ASC, id ASC",
            (cid,)).fetchall()] if conn.row_factory else []
        if not versions:
            columns = [d[0] for d in conn.execute(
                "SELECT id, version, text, status, evidence, ever_live, invalidated, created_ts "
                "FROM dream_versions WHERE claim_id = ? ORDER BY version ASC, id ASC",
                (cid,)).description]
            versions = [dict(zip(columns, r)) for r in conn.execute(
                "SELECT id, version, text, status, evidence, ever_live, invalidated, created_ts "
                "FROM dream_versions WHERE claim_id = ? ORDER BY version ASC, id ASC",
                (cid,)).fetchall()]

        def _ev_parts(raw):
            support, oppose = set(), set()
            if isinstance(raw, str) and raw.strip():
                try:
                    raw = json.loads(raw)
                except (TypeError, ValueError):
                    raw = None
            if isinstance(raw, dict):
                for k, v in raw.items():
                    if not isinstance(v, (list, tuple)):
                        continue
                    target = oppose if str(k) in ("oppose", "oppose_ids", "oppose_event_ids", "challenge") else support
                    for x in v:
                        try:
                            target.add(int(x))
                        except (TypeError, ValueError):
                            pass
            elif isinstance(raw, (list, tuple)):
                for x in raw:
                    try:
                        support.add(int(x))
                    except (TypeError, ValueError):
                        pass
            return support, oppose

        prior: list[dict] = []
        for ver in versions:
            status = str(ver.get("status") or "")
            raw_ev = ver.get("evidence")
            sup, opp = _ev_parts(raw_ev)
            rows = conn.execute(
                "SELECT event_id, relation FROM dream_evidence "
                "WHERE claim_id = ? AND claim_version = ?",
                (cid, int(ver.get("version") or 0))).fetchall()
            for rr in rows:
                eid = int(rr[0])
                if str(rr[1] or "support").lower() in ("oppose", "challenge"):
                    sup.discard(eid); opp.add(eid)
                else:
                    opp.discard(eid); sup.add(eid)
            live = (status in ("human_confirmed", "deep_verified")
                    and int(ver.get("ever_live") or 0) == 1
                    and int(ver.get("invalidated") or 0) == 0)
            if live and not sup and not opp and str(ver.get("version") or "") != "":
                same = next((p for p in reversed(prior)
                             if str(p.get("text") or "") == str(ver.get("text") or "")
                             and (p.get("support") or p.get("oppose"))), None)
                if same is not None:
                    sup = {int(x) for x in same.get("support", set())}
                    opp = {int(x) for x in same.get("oppose", set())}
                    existing = {int(r[0]) for r in conn.execute(
                        "SELECT id FROM events WHERE id IN (%s)" % ",".join("?" for _ in (sup | opp)),
                        tuple(sorted(sup | opp))).fetchall()} if (sup or opp) else set()
                    sup = {x for x in sup if x in existing}
                    opp = {x for x in opp if x in existing}
                    if sup or opp:
                        payload = json.dumps({"support": sorted(sup), "oppose": sorted(opp)},
                                             ensure_ascii=False)
                        conn.execute(
                            "UPDATE dream_versions SET evidence = ? WHERE id = ?",
                            (payload, int(ver["id"])))
                        for eid in sorted(sup | opp):
                            rel = "oppose" if eid in opp else "support"
                            row = conn.execute(
                                "SELECT id FROM dream_evidence WHERE claim_id = ? AND event_id = ?",
                                (cid, int(eid))).fetchone()
                            if row is not None:
                                conn.execute(
                                    "UPDATE dream_evidence SET claim_version = ?, relation = ? "
                                    "WHERE id = ?",
                                    (int(ver.get("version") or 0), rel, int(row[0])))
                            else:
                                conn.execute(
                                    "INSERT OR IGNORE INTO dream_evidence"
                                    "(claim_id, claim_version, event_id, run_id, ts, relation) "
                                    "VALUES(?,?,?,?,?,?)",
                                    (cid, int(ver.get("version") or 0), int(eid),
                                     None, float(ver.get("created_ts") or 0) if "created_ts" in ver else 0.0,
                                     rel))
            prior.append({**ver, "support": sup, "oppose": opp})
    # v17: nullable user_cue column + events_fts rebuild with user_cue.
    if "user_cue" not in event_cols:
        conn.execute("ALTER TABLE events ADD COLUMN user_cue TEXT")
    try:
        fts_cols = {row[1] for row in conn.execute("PRAGMA table_info(events_fts)")}
    except sqlite3.Error:
        fts_cols = set()
    if "user_cue" not in fts_cols:
        for stmt in (
            "DROP TRIGGER IF EXISTS events_fts_ai",
            "DROP TRIGGER IF EXISTS events_fts_ad",
            "DROP TRIGGER IF EXISTS events_fts_au",
            "DROP TABLE IF EXISTS events_fts",
            "CREATE VIRTUAL TABLE events_fts USING fts5("
            "  text, user_cue, content='events', content_rowid='id', tokenize='trigram'"
            ")",
            "CREATE TRIGGER events_fts_ai AFTER INSERT ON events BEGIN "
            "  INSERT INTO events_fts(rowid, text, user_cue) VALUES (new.id, new.text, new.user_cue); "
            "END",
            "CREATE TRIGGER events_fts_ad AFTER DELETE ON events BEGIN "
            "  INSERT INTO events_fts(events_fts, rowid, text, user_cue) VALUES ('delete', old.id, old.text, old.user_cue); "
            "END",
            "CREATE TRIGGER events_fts_au AFTER UPDATE OF text, user_cue ON events BEGIN "
            "  INSERT INTO events_fts(events_fts, rowid, text, user_cue) VALUES ('delete', old.id, old.text, old.user_cue); "
            "  INSERT INTO events_fts(rowid, text, user_cue) VALUES (new.id, new.text, new.user_cue); "
            "END",
            "INSERT INTO events_fts(events_fts) VALUES('rebuild')",
        ):
            conn.execute(stmt)

    # Dream triggers are part of the migration unit: ``IF NOT EXISTS`` would otherwise
    # keep an older trigger body (e.g. relation writes that only woke the source project).
    # Gate refresh behind schema_version or missing triggers and run it inside one
    # BEGIN IMMEDIATE transaction so concurrent writers never hit a trigger-loss window.
    dream_trigger_names = (
        "dream_events_ai", "dream_events_au", "dream_events_ad",
        "dream_ep_ai", "dream_ep_au", "dream_ep_ad",
        "dream_edges_ai", "dream_edges_au", "dream_edges_ad",
    )
    existing_triggers = {
        str(r[0]): str(r[1] or "") for r in conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type = 'trigger'"
        ).fetchall()
    }
    need_dream_triggers = (
        stored_version < SCHEMA_VERSION
        or any(name not in existing_triggers for name in dream_trigger_names)
        or "user_cue" not in existing_triggers.get("dream_events_au", "").split("ON events", 1)[0]
    )
    if need_dream_triggers:
        stmts = [s.strip() for s in DREAM_TRIGGERS.split("END;") if s.strip()]
        create_stmts = [s + "\nEND;" for s in stmts if "CREATE TRIGGER" in s]
        started_tx = False
        if not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
            started_tx = True
        try:
            for trigger in dream_trigger_names:
                conn.execute(f"DROP TRIGGER IF EXISTS {trigger}")
            for stmt in create_stmts:
                conn.execute(stmt)
            if started_tx:
                conn.execute("COMMIT")
        except Exception:
            if started_tx and conn.in_transaction:
                conn.execute("ROLLBACK")
            raise

    if stored_version != SCHEMA_VERSION:
        conn.execute(
            "INSERT INTO meta(key, value) VALUES('schema_version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(SCHEMA_VERSION),),
        )

    # ``count(*)`` on an external-content FTS table is answered from the *content* table, so it
    # is never 0 while ``events`` has rows — it cannot detect a missing index. The ``_docsize``
    # shadow table has one row per indexed document and is the honest emptiness probe.
    for table, fts in (("events", "events_fts"), ("artifacts", "artifacts_fts")):
        try:
            n_rows = conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            n_fts = conn.execute(f"SELECT count(*) FROM {fts}_docsize").fetchone()[0]
            if n_rows and not n_fts:
                conn.execute(f"INSERT INTO {fts}({fts}) VALUES('rebuild')")
        except sqlite3.Error:  # a broken FTS index must not stop the plugin from opening
            pass

    conn.commit()
