import os
import json
import hmac
import hashlib
import time
import asyncio
from datetime import date, timedelta
from urllib.parse import parse_qsl
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Dict, List, Literal, Optional
import asyncpg

DATABASE_URL = os.environ.get("DATABASE_URL")
# Токен бота из BotFather. Если переменная задана — запросы проверяются по подписи Telegram (initData).
# Если не задана — всё работает как раньше, без проверки (так ничего не ломается до настройки).
BOT_TOKEN = os.environ.get("BOT_TOKEN")
INITDATA_MAX_AGE = 30 * 24 * 3600  # initData старше 30 дней не принимаем

# ---------- База данных: «спящий» режим ----------
# Цель — чтобы без реальных запросов сервис НЕ трогал базу и не слал исходящий трафик:
#  • Railway усыпляет сервис, только если 5–10 минут нет исходящих пакетов, а открытое соединение с базой — это они;
#  • Neon усыпляет вычисления через 5 минут без запросов, а каждое новое подключение их будит.
# Поэтому: пул создаётся лениво (при первом реальном запросе, не при старте контейнера), постоянных соединений нет
# (min_size=0), простаивающее соединение закрывается через несколько секунд, а схема проверяется ОДНИМ запросом.
DDL = [
    """CREATE TABLE IF NOT EXISTS interval_progress (
                user_id BIGINT NOT NULL,
                interval_id TEXT NOT NULL,
                bar INTEGER NOT NULL DEFAULT 0,
                mastered BOOLEAN NOT NULL DEFAULT FALSE,
                correct_count INTEGER NOT NULL DEFAULT 0,
                wrong_count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, interval_id)
            )""",
    """CREATE TABLE IF NOT EXISTS interval_settings (
                user_id BIGINT PRIMARY KEY,
                enabled_intervals TEXT NOT NULL,
                fixed_root INTEGER,
                direction_mode TEXT NOT NULL DEFAULT 'both',
                instrument TEXT NOT NULL DEFAULT 'piano'
            )""",
    """CREATE TABLE IF NOT EXISTS vocal_attempts (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                level_id INTEGER NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                score INTEGER NOT NULL,
                stars INTEGER NOT NULL,
                hit_rate DOUBLE PRECISION NOT NULL,
                avg_abs_cents DOUBLE PRECISION,
                notes TEXT NOT NULL DEFAULT '[]'
            )""",
    """CREATE TABLE IF NOT EXISTS vocal_melodies (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                name TEXT NOT NULL,
                bpm DOUBLE PRECISION NOT NULL,
                beats DOUBLE PRECISION NOT NULL,
                tol INTEGER NOT NULL DEFAULT 40,
                notes TEXT NOT NULL DEFAULT '[]',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )""",
    'ALTER TABLE vocal_melodies ADD COLUMN IF NOT EXISTS note_count INTEGER NOT NULL DEFAULT 0',
    'CREATE INDEX IF NOT EXISTS vocal_melodies_user_idx ON vocal_melodies (user_id)',
    """CREATE TABLE IF NOT EXISTS vocal_note_stats (
                user_id BIGINT NOT NULL,
                level_id INTEGER NOT NULL,
                idx INTEGER NOT NULL,
                tries INTEGER NOT NULL DEFAULT 0,
                hits INTEGER NOT NULL DEFAULT 0,
                measured INTEGER NOT NULL DEFAULT 0,
                sum_err DOUBLE PRECISION NOT NULL DEFAULT 0,
                sum_abs DOUBLE PRECISION NOT NULL DEFAULT 0,
                sum_score DOUBLE PRECISION NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, level_id, idx)
            )""",
    'ALTER TABLE vocal_attempts ADD COLUMN IF NOT EXISTS accuracy DOUBLE PRECISION',
    'CREATE INDEX IF NOT EXISTS vocal_attempts_lvl_idx ON vocal_attempts (user_id, level_id, created_at DESC)',
    "UPDATE vocal_attempts SET notes = '[]' WHERE notes <> '[]'",
    """CREATE TABLE IF NOT EXISTS activity_days (
                user_id BIGINT NOT NULL,
                day DATE NOT NULL,
                PRIMARY KEY (user_id, day)
            )""",
    """CREATE TABLE IF NOT EXISTS skill_state (
                user_id BIGINT NOT NULL,
                skill_id TEXT NOT NULL,
                stage SMALLINT NOT NULL DEFAULT 1,
                mastery REAL NOT NULL DEFAULT 0,
                box SMALLINT NOT NULL DEFAULT 1,
                due_at DATE,
                attempts INT NOT NULL DEFAULT 0,
                recent TEXT NOT NULL DEFAULT '[]',
                stage_sessions SMALLINT NOT NULL DEFAULT 0,
                last_session TEXT,
                changed_at DATE,
                confusions TEXT NOT NULL DEFAULT '{}',
                unlocked BOOLEAN NOT NULL DEFAULT FALSE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (user_id, skill_id)
            )""",
    # стадия голоса — отдельно от стадии слуха (JSON: vs, vr, vn, vl)
    "ALTER TABLE skill_state ADD COLUMN IF NOT EXISTS voice TEXT NOT NULL DEFAULT '{}'",
    """CREATE TABLE IF NOT EXISTS session_log (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                day DATE NOT NULL,
                planned_blocks SMALLINT NOT NULL,
                done_blocks SMALLINT NOT NULL,
                minutes REAL NOT NULL DEFAULT 0,
                points INT NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'plan',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )""",
    'CREATE INDEX IF NOT EXISTS session_log_user_idx ON session_log (user_id, day)',
    """CREATE TABLE IF NOT EXISTS trainer_meta (
                user_id BIGINT PRIMARY KEY,
                voice_lo SMALLINT,
                voice_hi SMALLINT,
                last_control_sessions INT NOT NULL DEFAULT 0
            )""",
    """CREATE TABLE IF NOT EXISTS control_log (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                day DATE NOT NULL,
                skill_id TEXT NOT NULL,
                accuracy REAL NOT NULL
            )""",
    'CREATE INDEX IF NOT EXISTS control_log_user_idx ON control_log (user_id, day)',
    """CREATE TABLE IF NOT EXISTS vocal_progress (
                user_id BIGINT NOT NULL,
                level_id INTEGER NOT NULL,
                best_score INTEGER NOT NULL DEFAULT 0,
                best_stars INTEGER NOT NULL DEFAULT 0,
                attempts INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, level_id)
            )"""
]
SCHEMA_ID = hashlib.sha1("\n".join(DDL).encode()).hexdigest()[:16]  # меняется сам при любой правке схемы


async def init_db(p: asyncpg.Pool):
    async with p.acquire() as conn:
        await conn.execute("CREATE TABLE IF NOT EXISTS schema_version (id INT PRIMARY KEY, hash TEXT NOT NULL)")
        if await conn.fetchval("SELECT hash FROM schema_version WHERE id = 1") == SCHEMA_ID:
            return  # схема уже актуальна — больше ни одного запроса
        async with conn.transaction():
            await conn.execute(";\n".join(DDL))  # вся схема одним запросом (идемпотентно)
            await conn.execute(
                "INSERT INTO schema_version (id, hash) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash", SCHEMA_ID)


class _Acquire:
    def __init__(self, owner):
        self.owner, self.ctx = owner, None

    async def __aenter__(self):
        p = await self.owner._ensure()
        self.ctx = p.acquire()
        return await self.ctx.__aenter__()

    async def __aexit__(self, *exc):
        return await self.ctx.__aexit__(*exc)


class LazyPool:
    """Пул asyncpg, который ничего не делает, пока не нужен, и не держит соединений в простое."""

    def __init__(self):
        self._pool: Optional[asyncpg.Pool] = None
        self._ready = False
        self._lock = asyncio.Lock()

    async def _ensure(self) -> asyncpg.Pool:
        if self._ready:
            return self._pool
        async with self._lock:
            if self._pool is None:
                self._pool = await asyncpg.create_pool(
                    DATABASE_URL, min_size=0, max_size=3,
                    max_inactive_connection_lifetime=IDLE_CLOSE_SEC, timeout=20, command_timeout=20)
            if not self._ready:
                await init_db(self._pool)
                self._ready = True
        return self._pool

    def acquire(self):
        return _Acquire(self)

    async def close(self):
        if self._pool is not None:
            await self._pool.close()
            self._pool, self._ready = None, False


IDLE_CLOSE_SEC = 5  # простаивающее соединение с базой закрывается через 5 секунд
pool = LazyPool()


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield  # при старте контейнера к базе НЕ обращаемся
    await pool.close()


app = FastAPI(lifespan=lifespan)


def verify_init_data(init_data: str) -> Optional[int]:
    """Проверяет подпись initData по токену бота. Возвращает Telegram user id или None."""
    try:
        data = dict(parse_qsl(init_data, keep_blank_values=True))
        got = data.pop("hash", None)
        if not got:
            return None
        check = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
        secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
        calc = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(calc, got):
            return None
        if time.time() - int(data.get("auth_date", "0")) > INITDATA_MAX_AGE:
            return None
        return int(json.loads(data["user"])["id"])
    except Exception:
        return None


# Проверка личности: добавляется ДО CORS, чтобы ответы 401 тоже получали CORS-заголовки.
# user_id = 0 — гостевой профиль для открытия вне Telegram (в браузере); он не проверяется, как и раньше.
@app.middleware("http")
async def check_telegram_user(request: Request, call_next):
    if BOT_TOKEN and request.method != "OPTIONS":
        parts = request.url.path.split("/")  # ['', 'api', '<user_id>', ...]
        if len(parts) >= 3 and parts[1] == "api":
            try:
                uid = int(parts[2])
            except ValueError:
                uid = None
            if uid not in (None, 0):
                if verify_init_data(request.headers.get("x-telegram-init-data", "")) != uid:
                    return JSONResponse({"detail": "Unauthorized"}, status_code=401)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Telegram Mini App - сузить до конкретного домена после деплоя фронта
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- Models ----------

class SettingsPayload(BaseModel):
    enabled_intervals: list[str]
    fixed_root: Optional[int] = None
    direction_mode: str = "both"
    instrument: str = "piano"


class AnswerPayload(BaseModel):
    interval_id: str
    is_correct: bool
    new_bar: int
    mastered: bool


# ---------- Settings ----------

@app.get("/api/{user_id}/settings")
async def get_settings(user_id: int):
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT * FROM interval_settings WHERE user_id = $1", user_id
        )
        if not row:
            return {
                "enabled_intervals": ["M3", "P5", "P8"],
                "fixed_root": None,
                "direction_mode": "both",
                "instrument": "piano",
            }
        return {
            "enabled_intervals": json.loads(row["enabled_intervals"]),
            "fixed_root": row["fixed_root"],
            "direction_mode": row["direction_mode"],
            "instrument": row["instrument"],
        }


@app.put("/api/{user_id}/settings")
async def put_settings(user_id: int, payload: SettingsPayload):
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO interval_settings (user_id, enabled_intervals, fixed_root, direction_mode, instrument)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (user_id) DO UPDATE SET
                enabled_intervals = EXCLUDED.enabled_intervals,
                fixed_root = EXCLUDED.fixed_root,
                direction_mode = EXCLUDED.direction_mode,
                instrument = EXCLUDED.instrument
            """,
            user_id,
            json.dumps(payload.enabled_intervals),
            payload.fixed_root,
            payload.direction_mode,
            payload.instrument,
        )
    return {"ok": True}


# ---------- Progress ----------

@app.get("/api/{user_id}/progress")
async def get_progress(user_id: int):
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM interval_progress WHERE user_id = $1", user_id
        )
        return {
            r["interval_id"]: {
                "bar": r["bar"],
                "mastered": r["mastered"],
                "correct_count": r["correct_count"],
                "wrong_count": r["wrong_count"],
            }
            for r in rows
        }


@app.post("/api/{user_id}/answer")
async def post_answer(user_id: int, payload: AnswerPayload):
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO interval_progress (user_id, interval_id, bar, mastered, correct_count, wrong_count)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (user_id, interval_id) DO UPDATE SET
                bar = EXCLUDED.bar,
                mastered = EXCLUDED.mastered,
                correct_count = interval_progress.correct_count + EXCLUDED.correct_count,
                wrong_count = interval_progress.wrong_count + EXCLUDED.wrong_count
            """,
            user_id,
            payload.interval_id,
            payload.new_bar,
            payload.mastered,
            1 if payload.is_correct else 0,
            0 if payload.is_correct else 1,
        )
    return {"ok": True}



# ---------- Vocal (интонирование) ----------

MAX_ATTEMPTS_PER_LEVEL = 200  # старые попытки удаляются: база не растёт бесконечно


class AttemptNote(BaseModel):
    i: int = Field(ge=0, le=999)                              # номер ноты в упражнении
    st: Literal["h", "c", "m", "n"]                           # попал / близко / мимо / не спето
    e: Optional[float] = Field(default=None, ge=-1300, le=1300)  # отклонение в центах
    sc: float = Field(default=0, ge=0, le=1)                  # точность ноты 0..1


class VocalAttemptPayload(BaseModel):
    level_id: int = Field(ge=0, le=100_000_000)  # 0..99 — встроенные уровни, 1000+ — свои мелодии
    score: int = Field(ge=0, le=100000)
    stars: int = Field(ge=0, le=3)
    hit_rate: float = Field(ge=0, le=1)
    accuracy: Optional[float] = Field(default=None, ge=0, le=1)
    avg_abs_cents: Optional[float] = Field(default=None, ge=0, le=1300)
    notes: list[AttemptNote] = Field(default_factory=list, max_length=1000)


@app.post("/api/{user_id}/vocal/attempt")
async def post_vocal_attempt(user_id: int, payload: VocalAttemptPayload):
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                """
                INSERT INTO vocal_attempts (user_id, level_id, score, stars, hit_rate, accuracy, avg_abs_cents, notes)
                VALUES ($1, $2, $3, $4, $5, $6, $7, '[]')
                """,
                user_id, payload.level_id, payload.score, payload.stars,
                payload.hit_rate, payload.accuracy, payload.avg_abs_cents,
            )
            await conn.execute(
                """
                INSERT INTO vocal_progress (user_id, level_id, best_score, best_stars, attempts)
                VALUES ($1, $2, $3, $4, 1)
                ON CONFLICT (user_id, level_id) DO UPDATE SET
                    best_score = GREATEST(vocal_progress.best_score, EXCLUDED.best_score),
                    best_stars = GREATEST(vocal_progress.best_stars, EXCLUDED.best_stars),
                    attempts = vocal_progress.attempts + 1
                """,
                user_id, payload.level_id, payload.score, payload.stars,
            )
            if payload.notes:
                await conn.executemany(
                    """
                    INSERT INTO vocal_note_stats (user_id, level_id, idx, tries, hits, measured, sum_err, sum_abs, sum_score)
                    VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8)
                    ON CONFLICT (user_id, level_id, idx) DO UPDATE SET
                        tries = vocal_note_stats.tries + 1,
                        hits = vocal_note_stats.hits + EXCLUDED.hits,
                        measured = vocal_note_stats.measured + EXCLUDED.measured,
                        sum_err = vocal_note_stats.sum_err + EXCLUDED.sum_err,
                        sum_abs = vocal_note_stats.sum_abs + EXCLUDED.sum_abs,
                        sum_score = vocal_note_stats.sum_score + EXCLUDED.sum_score
                    """,
                    [
                        (
                            user_id, payload.level_id, n.i,
                            1 if n.st == "h" else 0,
                            0 if n.e is None else 1,
                            n.e or 0.0, abs(n.e or 0.0), n.sc,
                        )
                        for n in payload.notes
                    ],
                )
            # храним только последние N попыток на упражнение
            await conn.execute(
                """
                DELETE FROM vocal_attempts WHERE id IN (
                    SELECT id FROM vocal_attempts WHERE user_id = $1 AND level_id = $2
                    ORDER BY created_at DESC, id DESC OFFSET $3
                )
                """,
                user_id, payload.level_id, MAX_ATTEMPTS_PER_LEVEL,
            )
    return {"ok": True}


@app.get("/api/{user_id}/vocal/stats")
async def get_vocal_stats(user_id: int, level_id: int):
    """Динамика и разбор по нотам одного упражнения (запрашивается, только когда открыли статистику)."""
    async with pool.acquire() as conn:
        att = await conn.fetch(
            """
            SELECT created_at, hit_rate, accuracy, avg_abs_cents, stars, score
            FROM vocal_attempts WHERE user_id = $1 AND level_id = $2
            ORDER BY created_at DESC, id DESC LIMIT $3
            """,
            user_id, level_id, MAX_ATTEMPTS_PER_LEVEL,
        )
        notes = await conn.fetch(
            """
            SELECT idx, tries, hits, measured, sum_err, sum_abs, sum_score
            FROM vocal_note_stats WHERE user_id = $1 AND level_id = $2 ORDER BY idx
            """,
            user_id, level_id,
        )
    return {
        "attempts": [
            {
                "t": r["created_at"].isoformat(),
                "hit": r["hit_rate"],
                "acc": r["accuracy"],
                "err": r["avg_abs_cents"],
                "stars": r["stars"],
                "score": r["score"],
            }
            for r in reversed(att)  # от старых к новым — удобно рисовать график
        ],
        "notes": [dict(r) for r in notes],
    }


@app.get("/api/{user_id}/vocal/progress")
async def get_vocal_progress(user_id: int):
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT level_id, best_score, best_stars, attempts FROM vocal_progress WHERE user_id = $1",
            user_id,
        )
    levels = {
        str(r["level_id"]): {
            "best_score": r["best_score"],
            "best_stars": r["best_stars"],
            "attempts": r["attempts"],
        }
        for r in rows
    }
    # общий счёт = сумма рекордов по уровням (набить очки повторами одного уровня нельзя)
    return {"levels": levels, "total_points": sum(r["best_score"] for r in rows)}


# ---------- Свои мелодии ----------

class MelodyNote(BaseModel):
    id: Optional[str] = Field(default=None, max_length=32)
    midi: int = Field(ge=0, le=127)
    start: float = Field(ge=0, le=2048)
    dur: float = Field(gt=0, le=512)


class MelodyPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    bpm: float = Field(ge=20, le=300)
    beats: float = Field(ge=1, le=2048)
    tol: int = Field(default=40, ge=10, le=100)
    notes: list[MelodyNote] = Field(default_factory=list, max_length=1000)


def melody_row(r, with_notes=True):
    row = {
        "id": r["id"],
        "name": r["name"],
        "bpm": r["bpm"],
        "beats": r["beats"],
        "tol": r["tol"],
        "note_count": r["note_count"],
    }
    if with_notes:
        row["notes"] = json.loads(r["notes"])
    return row


async def wipe_melody_stats(conn, user_id: int, melody_id: int):
    """Статистика привязана к нотам мелодии — при изменении нот или удалении она теряет смысл."""
    lid = 1000 + melody_id
    for table in ("vocal_note_stats", "vocal_attempts", "vocal_progress"):
        await conn.execute(f"DELETE FROM {table} WHERE user_id = $1 AND level_id = $2", user_id, lid)


def notes_signature(notes):
    return [(n["midi"], round(n["start"], 3), round(n["dur"], 3)) for n in sorted(notes, key=lambda n: (n["start"], n["midi"]))]


@app.get("/api/{user_id}/vocal/melodies")
async def list_melodies(user_id: int):
    """Только описание мелодий (без нот) — список открывается дёшево; ноты берутся при открытии конкретной."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT id, name, bpm, beats, tol, note_count FROM vocal_melodies WHERE user_id = $1 ORDER BY created_at ASC",
            user_id,
        )
    return [melody_row(r, with_notes=False) for r in rows]


@app.get("/api/{user_id}/vocal/melodies/{melody_id}")
async def get_melody(user_id: int, melody_id: int):
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM vocal_melodies WHERE id = $1 AND user_id = $2", melody_id, user_id)
    if not row:
        raise HTTPException(status_code=404, detail="Melody not found")
    return melody_row(row)


@app.post("/api/{user_id}/vocal/melodies")
async def create_melody(user_id: int, payload: MelodyPayload):
    async with pool.acquire() as conn:
        count = await conn.fetchval("SELECT COUNT(*) FROM vocal_melodies WHERE user_id = $1", user_id)
        if count >= 200:
            raise HTTPException(status_code=400, detail="Too many melodies (limit 200)")
        row = await conn.fetchrow(
            """
            INSERT INTO vocal_melodies (user_id, name, bpm, beats, tol, notes, note_count)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *
            """,
            user_id, payload.name, payload.bpm, payload.beats, payload.tol,
            json.dumps([n.model_dump() for n in payload.notes]), len(payload.notes),
        )
    return melody_row(row)


@app.put("/api/{user_id}/vocal/melodies/{melody_id}")
async def update_melody(user_id: int, melody_id: int, payload: MelodyPayload):
    new_notes = [n.model_dump() for n in payload.notes]
    async with pool.acquire() as conn:
        async with conn.transaction():
            old = await conn.fetchrow("SELECT notes FROM vocal_melodies WHERE id = $1 AND user_id = $2", melody_id, user_id)
            if not old:
                raise HTTPException(status_code=404, detail="Melody not found")
            row = await conn.fetchrow(
                """
                UPDATE vocal_melodies
                SET name = $3, bpm = $4, beats = $5, tol = $6, notes = $7, note_count = $8, updated_at = NOW()
                WHERE id = $1 AND user_id = $2 RETURNING *
                """,
                melody_id, user_id, payload.name, payload.bpm, payload.beats, payload.tol,
                json.dumps(new_notes), len(new_notes),
            )
            # поменялись сами ноты (а не название/темп) — старая статистика по ним неактуальна
            if notes_signature(json.loads(old["notes"])) != notes_signature(new_notes):
                await wipe_melody_stats(conn, user_id, melody_id)
    return melody_row(row)


@app.delete("/api/{user_id}/vocal/melodies/{melody_id}")
async def delete_melody(user_id: int, melody_id: int):
    async with pool.acquire() as conn:
        async with conn.transaction():
            res = await conn.execute("DELETE FROM vocal_melodies WHERE id = $1 AND user_id = $2", melody_id, user_id)
            if res == "DELETE 0":
                raise HTTPException(status_code=404, detail="Melody not found")
            await wipe_melody_stats(conn, user_id, melody_id)
    return {"ok": True}



# ---------- Activity / streak ----------

class ActivityPayload(BaseModel):
    day: str  # YYYY-MM-DD по местному времени пользователя


@app.post("/api/{user_id}/activity")
async def post_activity(user_id: int, payload: ActivityPayload):
    try:
        d = date.fromisoformat(payload.day)
    except ValueError:
        raise HTTPException(status_code=422, detail="bad day")
    # дата берётся с устройства; допускаем разницу в сутки (часовые пояса), чтобы нельзя было «нарисовать» серию
    if abs((d - date.today()).days) > 1:
        raise HTTPException(status_code=400, detail="day out of range")
    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO activity_days (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING", user_id, d
        )
    return {"ok": True}


def _week(d: date):
    iso = d.isocalendar()
    return (iso[0], iso[1])


def streak_stats(days: List[date], t: date) -> dict:
    """Серия занятий с «заморозкой»: раз в неделю один пропущенный день не обнуляет серию
    (заморозка применяется сама). Считаются только дни с занятиями; замороженный день серию не удлиняет."""
    have = set(days)
    # лучшая серия: идём по дням вперёд
    best = run = 0
    used: set = set()
    prev = None
    for d in sorted(have):
        gap = (d - prev).days if prev is not None else None
        if gap == 1:
            run += 1
        elif gap == 2 and _week(prev + timedelta(days=1)) not in used:
            used.add(_week(prev + timedelta(days=1)))
            run += 1
        else:
            run, used = 1, set()
        best = max(best, run)
        prev = d
    # текущая серия: от последнего дня занятий назад
    past = [d for d in have if d <= t]
    current, frozen_yesterday, week_used = 0, False, set()
    if past:
        last = max(past)
        lag = (t - last).days
        alive = lag <= 1
        if lag == 2 and _week(t - timedelta(days=1)) not in week_used:
            alive, frozen_yesterday = True, True          # вчера пропущен — заморозка прикрывает его
            week_used.add(_week(t - timedelta(days=1)))
        if alive:
            d = last
            current = 1
            while True:
                if (d - timedelta(days=1)) in have:
                    d -= timedelta(days=1); current += 1; continue
                gap_day = d - timedelta(days=1)
                if (d - timedelta(days=2)) in have and _week(gap_day) not in week_used:
                    week_used.add(_week(gap_day)); d -= timedelta(days=2); current += 1; continue
                break
    return {
        "current": current, "best": best, "total": len(have), "today_done": t in have,
        "frozen": frozen_yesterday, "freeze_available": _week(t) not in week_used,
    }


@app.get("/api/{user_id}/activity")
async def get_activity(user_id: int, today: str):
    try:
        t = date.fromisoformat(today)
    except ValueError:
        raise HTTPException(status_code=422, detail="bad today")
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT day FROM activity_days WHERE user_id = $1 ORDER BY day", user_id)
    return streak_stats([r["day"] for r in rows], t)


# ---------- Тренировка дня (адаптивный тренер) ----------
# Клиент сам считает план и новое состояние навыков; сервер хранит состояние и журнал сессий.
# В ответах короткие ключи: id, st(age), ms (mastery), bx (box), du (due), at (attempts),
# rc (recent), ss (stage_sessions), ls (last_session), ch (changed), cf (confusions), un (unlocked).

class VoiceState(BaseModel):
    vs: int = Field(ge=1, le=5)
    vr: List[float] = Field(default_factory=list, max_length=20)
    vn: int = Field(ge=0, le=100, default=0)
    vl: Optional[str] = Field(default=None, max_length=64)


class SkillIn(BaseModel):
    id: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9:_.\-]+$")
    st: int = Field(ge=1, le=5)
    ms: float = Field(ge=0, le=1)
    bx: int = Field(ge=1, le=6)
    du: Optional[str] = None
    at: int = Field(ge=0, le=1_000_000)
    rc: List[float] = Field(default_factory=list, max_length=20)
    ss: int = Field(ge=0, le=100, default=0)
    ls: Optional[str] = Field(default=None, max_length=64)
    ch: Optional[str] = None
    cf: Dict[str, int] = Field(default_factory=dict, max_length=40)
    un: bool = False
    vo: Optional[VoiceState] = None  # старый клиент не присылает — тогда в базе остаётся как было


class SkillsPayload(BaseModel):
    skills: List[SkillIn] = Field(max_length=60)


class SessionEndPayload(BaseModel):
    day: str
    planned: int = Field(ge=1, le=30)
    done: int = Field(ge=0, le=30)
    minutes: float = Field(ge=0, le=240, default=0)
    source: str = Field(default="plan", pattern=r"^(plan|minimum|extra)$")


class ResetSkillPayload(BaseModel):
    skill_id: str = Field(min_length=3, max_length=64)


def _opt_date(v: Optional[str]) -> Optional[date]:
    if not v:
        return None
    try:
        return date.fromisoformat(v)
    except ValueError:
        raise HTTPException(status_code=422, detail="bad date")


async def _upsert_skills(conn, user_id: int, skills: List[SkillIn], overwrite: bool):
    for sk in skills:
        await conn.execute(
            """
            INSERT INTO skill_state (user_id, skill_id, stage, mastery, box, due_at, attempts, recent,
                                     stage_sessions, last_session, changed_at, confusions, unlocked, voice, updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
            """ + ("""
            ON CONFLICT (user_id, skill_id) DO UPDATE SET
                stage = EXCLUDED.stage, mastery = EXCLUDED.mastery, box = EXCLUDED.box, due_at = EXCLUDED.due_at,
                attempts = EXCLUDED.attempts, recent = EXCLUDED.recent, stage_sessions = EXCLUDED.stage_sessions,
                last_session = EXCLUDED.last_session, changed_at = EXCLUDED.changed_at,
                confusions = EXCLUDED.confusions, unlocked = EXCLUDED.unlocked, updated_at = now(),
                voice = CASE WHEN EXCLUDED.voice = '{}' THEN skill_state.voice ELSE EXCLUDED.voice END
            """ if overwrite else "ON CONFLICT (user_id, skill_id) DO NOTHING"),
            user_id, sk.id, sk.st, sk.ms, sk.bx, _opt_date(sk.du), sk.at, json.dumps(sk.rc),
            sk.ss, sk.ls, _opt_date(sk.ch), json.dumps(sk.cf), sk.un,
            json.dumps(dict(sk.vo)) if sk.vo else "{}",
        )


@app.get("/api/{user_id}/trainer/state")
async def trainer_state(user_id: int):
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT skill_id, stage, mastery, box, due_at, attempts, recent, stage_sessions, last_session, "
            "changed_at, confusions, unlocked, voice FROM skill_state WHERE user_id = $1", user_id)
    async with pool.acquire() as conn:
        meta = await conn.fetchrow(
            "SELECT voice_lo, voice_hi, last_control_sessions FROM trainer_meta WHERE user_id = $1", user_id)
        sessions = await conn.fetchval("SELECT count(*) FROM session_log WHERE user_id = $1 AND source <> 'extra' AND done_blocks::float / planned_blocks >= 0.7", user_id)
        control = await conn.fetch("SELECT day, round(avg(accuracy)::numeric, 3) AS acc FROM control_log WHERE user_id = $1 GROUP BY day ORDER BY day DESC LIMIT 6", user_id)
    return {"meta": {
        "voice": {"lo": meta["voice_lo"], "hi": meta["voice_hi"]} if meta and meta["voice_lo"] is not None else None,
        "sessions": int(sessions or 0),
        "last_control_sessions": meta["last_control_sessions"] if meta else 0,
        "control": [{"day": c["day"].isoformat(), "acc": float(c["acc"])} for c in control],
    }, "skills": [{
        "id": r["skill_id"], "st": r["stage"], "ms": round(float(r["mastery"]), 4), "bx": r["box"],
        "du": r["due_at"].isoformat() if r["due_at"] else None, "at": r["attempts"],
        "rc": json.loads(r["recent"]), "ss": r["stage_sessions"], "ls": r["last_session"],
        "ch": r["changed_at"].isoformat() if r["changed_at"] else None,
        "cf": json.loads(r["confusions"]), "un": r["unlocked"], "vo": json.loads(r["voice"]),
    } for r in rows]}


@app.post("/api/{user_id}/trainer/seed")
async def trainer_seed(user_id: int, payload: SkillsPayload):
    """Первичное заполнение из существующего прогресса. Уже имеющиеся навыки не затирает."""
    async with pool.acquire() as conn:
        async with conn.transaction():
            await _upsert_skills(conn, user_id, payload.skills, overwrite=False)
    return {"ok": True}


@app.post("/api/{user_id}/trainer/block-result")
async def trainer_block_result(user_id: int, payload: SkillsPayload):
    """Новое состояние навыков, затронутых блоком (включая только что открытые)."""
    async with pool.acquire() as conn:
        async with conn.transaction():
            await _upsert_skills(conn, user_id, payload.skills, overwrite=True)
    return {"ok": True}


@app.post("/api/{user_id}/trainer/session-end")
async def trainer_session_end(user_id: int, payload: SessionEndPayload):
    d = _opt_date(payload.day)
    if d is None or abs((d - date.today()).days) > 1:
        raise HTTPException(status_code=400, detail="day out of range")
    counted = payload.done / payload.planned >= 0.7  # засчитывается как день занятий
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "INSERT INTO session_log (user_id, day, planned_blocks, done_blocks, minutes, source) "
                "VALUES ($1,$2,$3,$4,$5,$6)",
                user_id, d, payload.planned, min(payload.done, payload.planned), payload.minutes, payload.source)
            if counted:
                await conn.execute(
                    "INSERT INTO activity_days (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING", user_id, d)
    return {"ok": True, "counted": counted}


@app.post("/api/{user_id}/trainer/reset-skill")
async def trainer_reset_skill(user_id: int, payload: ResetSkillPayload):
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM skill_state WHERE user_id = $1 AND skill_id = $2", user_id, payload.skill_id)
    return {"ok": True}



class MetaPayload(BaseModel):
    voice_lo: int = Field(ge=24, le=96)
    voice_hi: int = Field(ge=24, le=96)


@app.post("/api/{user_id}/trainer/meta")
async def trainer_meta_set(user_id: int, p: MetaPayload):
    """Комфортный диапазон голоса (MIDI-ноты) — по нему тренер подбирает тональности."""
    if p.voice_hi - p.voice_lo < 7:
        raise HTTPException(status_code=422, detail="range too narrow")
    async with pool.acquire() as conn:
        await conn.execute("INSERT INTO trainer_meta (user_id) VALUES ($1) ON CONFLICT DO NOTHING", user_id)
        await conn.execute("UPDATE trainer_meta SET voice_lo = $2, voice_hi = $3 WHERE user_id = $1", user_id, p.voice_lo, p.voice_hi)
    return {"ok": True}


class ControlRow(BaseModel):
    skill_id: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9:_.\-]+$")
    accuracy: float = Field(ge=0, le=1)


class ControlPayload(BaseModel):
    day: str
    rows: List[ControlRow] = Field(default_factory=list, max_length=20)


@app.post("/api/{user_id}/trainer/control")
async def trainer_control(user_id: int, p: ControlPayload):
    d = _opt_date(p.day)
    if d is None or abs((d - date.today()).days) > 1:
        raise HTTPException(status_code=400, detail="day out of range")
    async with pool.acquire() as conn:
        async with conn.transaction():
            for r in p.rows:
                await conn.execute("INSERT INTO control_log (user_id, day, skill_id, accuracy) VALUES ($1,$2,$3,$4)", user_id, d, r.skill_id, r.accuracy)
            sessions = await conn.fetchval("SELECT count(*) FROM session_log WHERE user_id = $1 AND source <> 'extra' AND done_blocks::float / planned_blocks >= 0.7", user_id)
            await conn.execute("INSERT INTO trainer_meta (user_id) VALUES ($1) ON CONFLICT DO NOTHING", user_id)
            await conn.execute("UPDATE trainer_meta SET last_control_sessions = $2 WHERE user_id = $1", user_id, int(sessions or 0))
    return {"ok": True}


@app.get("/api/{user_id}/bootstrap")
async def bootstrap(user_id: int, today: str):
    """Всё, что нужно приложению при открытии, ОДНИМ запросом: серия, состояние тренера, старый прогресс интервалов
    (для миграции), прогресс вокала и список своих мелодий. Один запрос = одно пробуждение базы и одно соединение
    (вызовы идут по очереди и переиспользуют соединение из пула)."""
    return {
        "activity": await get_activity(user_id, today),
        "trainer": await trainer_state(user_id),
        "intervals": await get_progress(user_id),
        "vocal": await get_vocal_progress(user_id),
        "melodies": await list_melodies(user_id),
    }


@app.get("/")
async def health():
    return {"status": "ok"}
