"""eventmem_core.install — put a decision backend on this machine.

Two downloads and one config file:

1. **llama.cpp** — the release whose asset matches this machine (linux/windows, x64/arm64,
   cuda / vulkan / avx512 …).  Asset names are the part of this that rots, so the rule is a
   preference list in :data:`BACKEND_PREFERENCE`, not a wall of ``if``s, and every install
   prints which asset it picked and why.
2. **A decision model** — a GGUF from HuggingFace.  The file is chosen by quant from the
   repo's own file list (never guessed), streamed with ``Range`` resume, and checked against
   the sha256 HF publishes when it publishes one.
3. **A pack** — ``backends/<name>/config.yaml`` pointing at those two, so the daemon can
   launch it and ``decision.Chain`` can find it.

Nothing here needs a third-party package: urllib, zipfile/tarfile, hashlib.

The URL shapes (as of 2026-11)::

    https://api.github.com/repos/ggml-org/llama.cpp/releases/latest
    https://huggingface.co/api/models/<repo>
    https://huggingface.co/<repo>/resolve/main/<file>?download=true

``HF_ENDPOINT`` redirects the last two (``https://hf-mirror.com`` in mainland China).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Optional
from urllib.parse import quote, urlsplit

__all__ = [
    "BACKEND_PREFERENCE", "DEFAULT_REPO", "DEFAULT_QUANT",
    "Paths", "probe_hardware", "pick_asset", "pick_model_file", "resolve_release",
    "EMBEDDING_PRESETS", "DECISION_PRESETS", "EXTERNAL_TEMPLATES", "MIRROR_PRESETS",
    "download", "install_llama", "install_model", "install_embedding", "make_pack",
    "install", "install_recommended", "state",
    "set_progress", "main",
]

LLAMA_RELEASES_API = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=30"
HF_API = "https://huggingface.co/api/models/{repo}"
HF_FILE = "https://huggingface.co/{repo}/resolve/main/{file}?download=true"

DEFAULT_REPO = "ggml-org/lev-GGUF"
DEFAULT_QUANT = "Q4_K_M"
DEFAULT_EMBEDDING = "qwen3-embedding-0.6b"
EMBEDDING_PRESETS = {
    DEFAULT_EMBEDDING: {"label": "Qwen3-Embedding-0.6B ONNX",
                        "repo": "onnx-community/Qwen3-Embedding-0.6B-ONNX", "quant": "int8",
                        "tokenizer_file": "tokenizer.json", "file": "onnx/model_int8.onnx",
                        "size": "~0.63 GB", "protocol": "onnx", "license": "apache-2.0"},
}
DECISION_PRESETS = {
    "lev": {"label": "Lev", "repo": DEFAULT_REPO, "quant": DEFAULT_QUANT,
            "file": "lev-Q4_K_M.gguf", "size": "~3.03 GB", "protocol": "systemone",
            "license": "apache-2.0"},
}
EXTERNAL_TEMPLATES = {
    "lmstudio": {"label": "LM Studio", "base_url": "http://127.0.0.1:1234",
                 "model": "lev", "protocol": "systemone", "external": True},
    "local-judge": {"label": "Local judge", "base_url": "http://127.0.0.1:18090",
                    "model": "local-judge", "protocol": "systemone", "external": True},
    "startlux": {"label": "StartLux", "base_url": "http://127.0.0.1:18090",
                 "model": "StartLux-Decision-v1.1-4B-Instant", "protocol": "systemone", "external": True},
    "typesafe": {"label": "TypeSafe", "base_url": "https://api.typesafe.ai",
                 "model": "jev-latest", "protocol": "systemone", "api_key_env": "TYPESAFE_API_KEY",
                 "license": "proprietary"},
    "openai-compatible": {"label": "OpenAI-compatible", "base_url": "", "model": "",
                          "protocol": "openai-decisions", "external": True, "api_key_env": ""},
    "llama-logprobs": {"label": "llama.cpp server (logprobs)", "base_url": "http://127.0.0.1:18092",
                       "model": "KnowLine-4B-Gen5.5", "protocol": "llama-logprobs",
                       "external": True, "prompt_style": "knowline", "chat_wrapper": "auto",
                       "read_twice": True, "temperature": 1.0, "top_logprobs": 64},
    "openai-logprobs": {"label": "OpenAI Logprobs", "base_url": "https://api.openai.com",
                        "model": "gpt-4o-mini", "protocol": "openai-logprobs",
                        "api_key_env": "OPENAI_API_KEY", "prompt_style": "generic",
                        "top_logprobs": 20},
    "ollama-chat-json": {"label": "Ollama (Chat JSON)", "base_url": "http://127.0.0.1:11434",
                         "model": "qwen3:8b", "protocol": "chat-json",
                         "external": True, "discrete_confidence": 0.85},
}
MIRROR_PRESETS = {
    "huggingface": {"label": "Hugging Face", "endpoint": "https://huggingface.co"},
    "hf-mirror": {"label": "HF Mirror (hf-mirror.com)", "endpoint": "https://hf-mirror.com"},
}

#: Asset-name substrings to prefer, by (os, accelerator).  First hit wins; an empty tuple
#: means "the plain build".  Windows CPU builds are named by accelerator slot ("cpu").
BACKEND_PREFERENCE: dict[tuple[str, str], tuple[str, ...]] = {
    ("linux", "none"): (),
    ("linux", "nvidia"): ("cuda",),
    ("linux", "amd"): ("vulkan", "rocm", "hip"),
    ("windows", "none"): ("cpu", "avx512", "avx2", "noavx"),
    ("windows", "nvidia"): ("cuda",),
    ("windows", "amd"): ("vulkan", "rocm", "hip"),
}

#: Anything that names a *backend other than plain CPU*.  Used to keep the "plain build"
#: filter honest: `openvino` and `opencl` are easy to miss and are not plain.
_ACCEL_TAGS = ("cuda", "vulkan", "hip", "rocm", "sycl", "musa", "kompute", "openvino",
               "opencl", "zdnn", "snapdragon", "metal")


# --------------------------------------------------------------------------- paths

@dataclass(frozen=True)
class Paths:
    """Everything the installer touches, under one root (default ``~/.hermes/eventmem``)."""

    root: str
    models_dir: str = ""
    backends_dir: str = ""

    @property
    def base(self) -> Path:
        return Path(self.root).expanduser()

    @property
    def runtimes(self) -> Path:
        return self.base / "runtimes" / "llama.cpp"

    @property
    def models(self) -> Path:
        return Path(self.models_dir).expanduser() if self.models_dir else self.base / "models"

    @property
    def backends(self) -> Path:
        return Path(self.backends_dir).expanduser() if self.backends_dir else self.base / "backends"

    @property
    def binary_state(self) -> Path:
        return self.runtimes / "current.json"


# --------------------------------------------------------------------------- hardware

def _nvidia() -> str:
    """``"nvidia"`` when an NVIDIA driver answers, else ``""``.  Never raises."""
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                             capture_output=True, text=True, timeout=5, check=False)
    except Exception:  # noqa: BLE001 - no driver, no container, no nvidia-smi
        return ""
    return "nvidia" if out.returncode == 0 and out.stdout.strip() else ""


def probe_hardware() -> dict[str, Any]:
    """What this machine can run.  Best effort: a wrong guess only picks a slower build."""
    system = platform.system().lower()
    os_name = "windows" if system.startswith("win") else "linux"
    machine = platform.machine().lower()
    arch = "arm64" if machine in ("aarch64", "arm64") else "x64"
    accel = _nvidia() or ("amd" if shutil.which("rocm-smi") else "none")
    return {"os": os_name, "arch": arch, "accel": accel, "system": system,
            "machine": machine, "cpu": platform.processor() or platform.machine()}


# --------------------------------------------------------------------------- picking

def _asset_name(asset: Any) -> str:
    if isinstance(asset, dict):
        return str(asset.get("name") or "")
    return str(asset)


def _url_name(url: str) -> str:
    """The file name a URL ends with (query string and redirects ignored)."""
    return Path(urlsplit(url).path).name or "llama-download"


def _cuda_version(name: str) -> tuple[int, int]:
    match = re.search(r"cuda-(\d+)\.(\d+)", name)
    return (int(match.group(1)), int(match.group(2))) if match else (99, 99)


def pick_asset(assets: Iterable[Any], hardware: dict[str, Any]) -> Optional[Any]:
    """The llama.cpp release asset for *hardware*; ``None`` when nothing fits.

    Rules, in order: it must be a binary package (``bin``) for this OS and arch; then the
    accelerator preference list decides; then the plain build.  ``cudart`` packs are the
    CUDA *libraries*, not the server, so they are never picked.  Among several CUDA builds
    the **lowest** toolkit version wins — it runs on more drivers.
    """
    os_name = hardware.get("os", "linux")
    arch = hardware.get("arch", "x64")
    accel = hardware.get("accel", "none")
    mac = hardware.get("system") == "darwin" or os_name == "macos"
    os_tags = ("macos", "darwin") if mac else (("ubuntu",) if os_name == "linux" else ("win",))

    pool = []
    for asset in assets:
        name = _asset_name(asset).lower()
        if "bin" not in name or "cudart" in name:
            continue
        if not any(tag in name for tag in os_tags) or arch not in name:
            continue
        pool.append(asset)
    if not pool:
        return None

    preference = ("metal",) if mac else BACKEND_PREFERENCE.get((os_name, accel), ())
    for tag in preference:
        matches = [a for a in pool if tag in _asset_name(a).lower()]
        if matches:
            if tag == "cuda":
                matches.sort(key=lambda a: _cuda_version(_asset_name(a).lower()))
            return matches[0]
    # plain build: nothing that smells like an accelerator or an instruction-set variant
    for asset in pool:
        name = _asset_name(asset).lower()
        if not any(tag in name for tag in _ACCEL_TAGS + ("avx",)):
            return asset
    # Windows CPU builds used to exist only as avx variants; take the slowest safe one last.
    for fallback in ("avx2", "avx512", "noavx"):
        for asset in pool:
            if fallback in _asset_name(asset).lower():
                return asset
    return None


def resolve_release(hardware: dict[str, Any], *, api: str = LLAMA_RELEASES_API,
                    http=None) -> tuple[Optional[dict], Optional[Any]]:
    """Newest release that actually ships a binary for this machine.

    ``/releases/latest`` is **not** usable: as of 2026-11 it points at a semver release
    (``v0.9.0``) whose only asset is ``nightly-tag.txt``, while the binaries live on the
    ``b####`` prereleases.  So we walk the release list and take the first one that has a
    matching asset — a stable release wins automatically if it ever ships one.
    """
    fetch = http or _http_json
    releases = fetch(api)
    if isinstance(releases, dict):       # a single-release response, as in tests
        releases = [releases]
    for release in releases:
        asset = pick_asset(release.get("assets") or [], hardware)
        if asset is not None:
            return release, asset
    return None, None


def pick_model_file(files: Iterable[str], quant: str = DEFAULT_QUANT) -> Optional[str]:
    """The GGUF whose name carries *quant*; exact-ish match first, then a looser one."""
    names = [name for name in files if str(name).lower().endswith(".gguf")]
    upper = quant.upper()
    exact = [n for n in names if Path(n).stem.upper().endswith("-" + upper)]
    if exact:
        return sorted(exact, key=len)[0]
    loose = [n for n in names if upper in Path(n).stem.upper()]
    if loose:
        return sorted(loose, key=len)[0]
    return None


# --------------------------------------------------------------------------- http

def http_url(value: str) -> str:
    parsed = urlsplit(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None:
        raise ValueError("需要 http:// 或 https:// URL（不能包含用户名或密码）")
    return value


def _endpoint(endpoint: str = "") -> str:
    return http_url(endpoint or os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")


def _remote_path(value: str) -> str:
    if any(not part or part in (".", "..") or any(c in part for c in '\\:\x00')
           for part in value.split("/")):
        raise ValueError(f"非法仓库路径：{value!r}")
    return quote(value, safe="/")


def validate_name(name: str) -> str:
    if (not name or name.startswith((".", "_")) or name.endswith((".", " "))
            or any(c in '/\\:<>"|?*' or ord(c) < 32 for c in name)
            or re.fullmatch(r"(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])", name.split(".")[0])):
        raise ValueError("名字只能是一层有效目录名（不能以 . 或 _ 开头）")
    return name


def _http_json(url: str, *, timeout: float = 30.0) -> dict[str, Any]:
    request = urllib.request.Request(url, headers={
        "Accept": "application/json",
        "User-Agent": "eventmem-install/1",
    })
    with urllib.request.urlopen(request, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _sha256(path: Path, *, chunk: int = 1 << 20) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(chunk), b""):
            digest.update(block)
    return digest.hexdigest()


def download(url: str, dest: str | Path, *, expected_sha: str = "", label: str = "",
             timeout: float = 60.0) -> Path:
    """Stream *url* to *dest*, resuming a ``.part`` file, then verify the sha when given.

    Resume is a ``Range`` request for the bytes already on disk; a server that ignores it
    restarts from zero rather than corrupting the file.
    """
    target = Path(dest)
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    have = part.stat().st_size if part.exists() else 0

    headers = {"User-Agent": "eventmem-install/1"}
    if have:
        headers["Range"] = f"bytes={have}-"
    request = urllib.request.Request(url, headers=headers)
    try:
        resp_ctx = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        if have and exc.code == 416:
            part.unlink(missing_ok=True)
            have = 0
            retry_headers = {"User-Agent": "eventmem-install/1"}
            request = urllib.request.Request(url, headers=retry_headers)
            resp_ctx = urllib.request.urlopen(request, timeout=timeout)
        else:
            raise
    with resp_ctx as resp:
        status = int(getattr(resp, "status", 200) or 200)
        if have and status != 206:      # server ignored Range: start over
            have = 0
            mode = "wb"
        else:
            mode = "ab" if have else "wb"
        total = 0
        length = resp.headers.get("Content-Length")
        try:
            total = int(length) + have if length else 0
        except ValueError:
            total = 0
        with open(part, mode) as handle:
            copied = last_report = have
            _progress(label or target.name, have, total)
            for block in iter(lambda: resp.read(1 << 20), b""):
                handle.write(block)
                copied += len(block)
                if copied - last_report >= (32 << 20):
                    _progress(label or target.name, copied, total)
                    last_report = copied
    final = part.stat().st_size if part.exists() else 0
    if total and final != total:
        raise RuntimeError(f"{target.name}: 下载未完成（{final}/{total} bytes）")

    if expected_sha:
        got = _sha256(part)
        if got.lower() != expected_sha.lower():
            part.unlink(missing_ok=True)
            raise RuntimeError(f"{target.name}: sha256 不匹配（{got[:12]} ≠ {expected_sha[:12]}）")
    os.replace(part, target)
    _progress(label or target.name, final, total, done_flag=True)
    return target


#: One progress listener, replaced by the daemon while an install job runs so the GUI can
#: draw a bar.  A list, not a bare global, so the setter cannot shadow the reader.
_PROGRESS: list[Any] = [None]


def set_progress(hook: Optional[Any]) -> None:
    """Install ``fn(label, done_bytes, total_bytes, done_flag)``; ``None`` restores stderr."""
    _PROGRESS[0] = hook


def _progress(label: str, done: int, total: int, *, done_flag: bool = False) -> None:
    hook = _PROGRESS[0]
    if hook is not None:
        try:
            hook(label, done, total, done_flag)
        except Exception:  # noqa: BLE001 - a broken listener must not abort a download
            _PROGRESS[0] = None
        return
    if not sys.stderr.isatty():
        if done_flag:
            print(f"  {label}: {done / 1e6:.1f} MB", file=sys.stderr)
        return
    pct = f" {done * 100 // total:3d}%" if total else ""
    end = "\n" if done_flag else "\r"
    print(f"  {label}: {done / 1e6:.1f} MB{pct}", end=end, file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- llama.cpp

def _safe_extract_tar(bundle: tarfile.TarFile, into: Path) -> None:
    """Manual fallback for Python < 3.11.4 without ``tarfile`` extraction filters."""
    root = into.resolve()
    safe_members: list[tarfile.TarInfo] = []
    for member in bundle.getmembers():
        if member.isdev() or member.ischr() or member.isblk() or member.isfifo():
            raise RuntimeError(f"refusing unsafe tar member: {member.name!r}")
        name = member.name
        if not name or name.startswith(("/", "\\")) or "\x00" in name:
            raise RuntimeError(f"refusing unsafe tar member path: {name!r}")
        parts = Path(name).parts
        if ".." in parts:
            raise RuntimeError(f"refusing path-traversal tar member: {name!r}")
        dest = (root / name).resolve()
        try:
            dest.relative_to(root)
        except ValueError as exc:
            raise RuntimeError(f"refusing escaping tar member: {name!r}") from exc
        if member.issym() or member.islnk():
            link = member.linkname
            if not link or link.startswith(("/", "\\")) or "\x00" in link:
                raise RuntimeError(f"refusing unsafe tar link target: {name!r} -> {link!r}")
            link_base = dest.parent if member.issym() else root
            target = (link_base / link).resolve()
            try:
                target.relative_to(root)
            except ValueError as exc:
                raise RuntimeError(f"refusing escaping tar link: {name!r} -> {link!r}") from exc
        safe_members.append(member)
    bundle.extractall(into, members=safe_members)  # noqa: S202 - validated above


def _extract(archive: Path, into: Path) -> None:
    into.mkdir(parents=True, exist_ok=True)
    if archive.name.lower().endswith(".zip"):
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(into)
        return
    with tarfile.open(archive) as bundle:  # noqa: S202 - our own download
        try:
            bundle.extractall(into, filter="data")   # 3.12+, backported to 3.11.4
        except TypeError:                             # pragma: no cover - old 3.11
            _safe_extract_tar(bundle, into)


def _find_binary(root: Path) -> Optional[Path]:
    names = ("llama-server", "llama-server.exe")
    for path in sorted(root.rglob("*")):
        if path.is_file() and path.name in names:
            return path
    return None


def install_llama(paths: Paths, *, hardware: Optional[dict[str, Any]] = None,
                  release_api: str = LLAMA_RELEASES_API,
                  asset_url: str = "", llama_mirror: str = "") -> dict[str, Any]:
    """Download the matching llama.cpp release and record where ``llama-server`` lives."""
    hw = hardware or probe_hardware()

    if asset_url:
        chosen = {"name": _url_name(asset_url), "browser_download_url": http_url(asset_url)}
        tag = "custom"
    else:
        release, chosen = resolve_release(hw, api=release_api)
        if chosen is None:
            raise RuntimeError(
                "没有匹配的 llama.cpp 发行包；用 --llama-url 指定一个（"
                f"{hw['os']}/{hw['arch']}/{hw['accel']}）")
        tag = str(release.get("tag_name") or "unknown")
    name = str(chosen.get("name") or "")
    url = str(chosen.get("browser_download_url") or "")
    if not url:
        raise RuntimeError(f"发行包 {name} 没有下载地址")

    if llama_mirror and not asset_url:
        url = http_url(llama_mirror).rstrip("/") + "/" + url
    # Separate custom URLs even if their archives share the same filename. Otherwise a
    # second override could publish the binary extracted from the previous URL.
    folder = "custom-" + hashlib.sha256(url.encode()).hexdigest()[:16] if asset_url else validate_name(tag)
    target_dir = paths.runtimes / folder
    archive = target_dir / validate_name(name)
    if archive.exists() and not _find_binary(target_dir):
        archive.unlink()                      # half-extracted from an earlier run
    if not archive.exists():
        print(f"llama.cpp {tag}: {name}", file=sys.stderr)
        digest = str(chosen.get("digest") or "")
        download(url, archive, expected_sha=digest.removeprefix("sha256:")
                 if digest.startswith("sha256:") else "", label=name)
    binary = _find_binary(target_dir)
    if binary is None:                     # fresh download, or a half-extracted earlier run
        _extract(archive, target_dir)
        binary = _find_binary(target_dir)
    if binary is None:
        raise RuntimeError(f"{name} 里没有 llama-server")
    binary.chmod(binary.stat().st_mode | 0o755)
    state = {"binary": str(binary), "build": tag, "asset": name, "url": url,
             "hardware": hw, "ts": time.time()}
    paths.runtimes.mkdir(parents=True, exist_ok=True)
    paths.binary_state.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"llama-server -> {binary}", file=sys.stderr)
    return state


def _extract_and_return(archive: Path, into: Path) -> Path:
    _extract(archive, into)
    return into


# --------------------------------------------------------------------------- models

def _hf_metadata(repo: str, endpoint: str) -> tuple[dict, dict[str, str]]:
    url = HF_API.format(repo=_remote_path(repo)).replace("https://huggingface.co", endpoint, 1)
    meta = _http_json(url + "?blobs=true")
    files = {}
    for sibling in meta.get("siblings") or []:
        if isinstance(sibling, dict) and isinstance(sibling.get("rfilename"), str):
            files[sibling["rfilename"]] = str((sibling.get("lfs") or {}).get("sha256") or "")
        elif isinstance(sibling, str):
            files[sibling] = ""
    return meta, files


def _hf_download(base: str, repo: str, filename: str, target: Path, expected: str,
                 *, force: bool = False) -> None:
    url = HF_FILE.format(repo=_remote_path(repo), file=_remote_path(filename))
    if not force and target.is_file() and (not expected or _sha256(target).lower() == expected.lower()):
        print(f"已存在 {target}", file=sys.stderr)
        return
    print(f"{repo}: {filename}", file=sys.stderr)
    download(url.replace("https://huggingface.co", base, 1), target,
             expected_sha=expected, label=filename)


def install_model(paths: Paths, repo: str = DEFAULT_REPO, quant: str = DEFAULT_QUANT,
                  *, endpoint: str = "") -> dict[str, Any]:
    """Fetch one GGUF from a HuggingFace repo, verified, into ``models/<name>/``."""
    base = _endpoint(endpoint)
    meta, files = _hf_metadata(repo, base)
    filename = pick_model_file(files, quant)
    if filename is None:
        have = ", ".join(sorted({Path(f).stem.split("-")[-1] for f in files if f.endswith(".gguf")}))
        raise RuntimeError(f"{repo} 里没有 {quant} 量化（有：{have or '空'}）")
    expected = files[filename]
    _remote_path(filename)
    folder = paths.models / validate_name(repo.split("/")[-1].removesuffix("-GGUF").lower())
    target = folder / filename
    _hf_download(base, repo, filename, target, expected)
    return {"repo": repo, "file": filename, "path": str(target), "sha256": expected,
            "license": str((meta.get("cardData") or {}).get("license") or ""),
            "folder": str(folder)}


def install_embedding(paths: Paths, *, repo: str = "", quant: str = "int8", endpoint: str = "",
                      force: bool = False, model_file: str = "",
                      tokenizer_file: str = "") -> dict[str, Any]:
    """Install the preset (or a compatible ONNX export) using the same resumable downloader."""
    preset = EMBEDDING_PRESETS[DEFAULT_EMBEDDING]
    repo = repo or preset["repo"]
    tokenizer_file = tokenizer_file or preset["tokenizer_file"]
    base = _endpoint(endpoint)
    meta, files = _hf_metadata(repo, base)
    quant = quant.lower()
    if not model_file:
        variants = {
            "int8": ("model_int8.onnx", "model_quantized.onnx", "model.onnx"),
            "quantized": ("model_quantized.onnx",),
            "fp32": ("model.onnx",),
        }.get(quant, (f"model_{quant}.onnx",))
        model_file = next((path for name in variants for path in (f"onnx/{name}", name)
                           if path in files), "")
    for path in (tokenizer_file, model_file):
        if path not in files:
            raise RuntimeError(f"{repo} 缺少 {path or f'{quant} ONNX'}")
    if not model_file.lower().endswith(".onnx"):
        raise ValueError("model_file 必须是 ONNX 文件")
    # Publish the graph last so discovery cannot see it before the tokenizer/sidecar.
    # Use the first filename in Encoder.MODEL_FILES so the selected file wins over old fallbacks.
    folder = paths.models / DEFAULT_EMBEDDING
    sidecar = model_file + "_data"
    downloads = [(tokenizer_file, "tokenizer.json")]
    if sidecar in files:
        downloads.append((sidecar, Path(sidecar).name))
    downloads.append((model_file, "model_int8.onnx"))
    for source, dest in downloads:
        _hf_download(base, repo, source, folder / dest, files[source], force=force)
    return {"repo": repo, "file": model_file, "quant": quant, "dir": str(folder),
            "files": [dest for _, dest in downloads],
            "license": str((meta.get("cardData") or {}).get("license")
                           or (preset["license"] if repo == preset["repo"] else ""))}


# --------------------------------------------------------------------------- pack

def make_pack(paths: Paths, name: str, *, weights: str, protocol: str = "systemone",
              model: str = "", license: str = "", force: bool = False) -> Path:
    """Write ``backends/<name>/config.yaml`` — hand-editable from then on."""
    folder = paths.backends / validate_name(name)
    folder.mkdir(parents=True, exist_ok=True)
    config = folder / "config.yaml"
    if config.exists() and not force:
        raise RuntimeError(f"{config} 已存在（加 --force 覆盖）")
    lines = [
        "# 由 `eventmem models install` 生成；之后可以随便改，GUI 与手写读写同一份文件。",
        f"protocol: {json.dumps(protocol, ensure_ascii=False)}",
        f"model: {json.dumps(model or name, ensure_ascii=False)}",
        f"weights: {json.dumps(weights, ensure_ascii=False)}",
        "launch: auto",
        "args: []",
    ]
    if license:
        text = license if re.fullmatch(r"[A-Za-z][A-Za-z0-9.]*-[A-Za-z0-9.-]+", license) \
            else json.dumps(license, ensure_ascii=False)
        lines.append(f"license: {text}")
    config.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return config


# --------------------------------------------------------------------------- orchestration

def _llama_state(paths: Paths) -> dict[str, Any]:
    try:
        value = json.loads(paths.binary_state.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def install(paths: Paths, name: str = "lev", *, repo: str = DEFAULT_REPO,
            quant: str = DEFAULT_QUANT, skip_llama: bool = False,
            llama_url: str = "", force: bool = False, endpoint: str = "",
            llama_mirror: str = "", on_stage=None) -> dict[str, Any]:
    """Install the decision model and pack, with an optional llama.cpp stage."""
    config = paths.backends / validate_name(name) / "config.yaml"
    if config.exists() and not force:
        raise RuntimeError(f"{config} 已存在（加 --force 覆盖）")
    hw = probe_hardware()
    result: dict[str, Any] = {"hardware": hw}
    steps = 1 if skip_llama else 2
    if not skip_llama:
        if on_stage:
            on_stage(1, steps, "llama.cpp")
        result["llama"] = install_llama(paths, hardware=hw, asset_url=llama_url,
                                        llama_mirror=llama_mirror)
    if on_stage:
        on_stage(steps, steps, "decision")
    model = install_model(paths, repo, quant, endpoint=endpoint)
    result["model"] = model
    try:
        weights = os.path.relpath(model["path"], paths.backends / name)
    except ValueError:  # Windows: weight directory and pack on different drives.
        weights = str(Path(model["path"]).resolve())
    result["pack"] = str(make_pack(paths, name, weights=weights, model=name,
                                   license=model.get("license", ""), force=force))
    return result


def install_recommended(paths: Paths, *, endpoint: str = "", skip_llama: bool = False,
                        llama_url: str = "", llama_mirror: str = "", force: bool = False,
                        on_stage=None, on_embedding=None) -> dict[str, Any]:
    """Embedding first, then any missing runtime, then Lev. Existing packs are not overwritten."""
    marker = _llama_state(paths)
    binary = marker.get("binary")
    skip = skip_llama or (not llama_url and isinstance(binary, str) and Path(binary).is_file())
    steps = 2 if skip else 3
    if on_stage:
        on_stage(1, steps, "embedding")
    embedding = install_embedding(paths, endpoint=endpoint, force=force)
    if on_embedding:
        on_embedding()
    preset = DECISION_PRESETS["lev"]
    config = paths.backends / "lev" / "config.yaml"
    if config.is_file() and not force:
        # Adding the vector arm to an existing installation must preserve a hand-edited pack.
        result = {"hardware": probe_hardware(), "pack": str(config), "pack_reused": True}
        if not skip:
            if on_stage:
                on_stage(2, steps, "llama.cpp")
            result["llama"] = install_llama(paths, hardware=result["hardware"], asset_url=llama_url,
                                            llama_mirror=llama_mirror)
        if on_stage:
            on_stage(steps, steps, "decision")
    else:
        result = install(paths, "lev", repo=preset["repo"], quant=preset["quant"], skip_llama=skip,
                         llama_url=llama_url, llama_mirror=llama_mirror, force=force, endpoint=endpoint,
                         on_stage=(lambda step, _total, phase: on_stage(step + 1, steps, phase))
                         if on_stage else None)
    return {**result, "embedding": embedding}


def presets() -> dict[str, Any]:
    return {"embedding": EMBEDDING_PRESETS, "decision": DECISION_PRESETS,
            "external_templates": EXTERNAL_TEMPLATES, "mirrors": MIRROR_PRESETS}


def embedding_state(models: Path) -> dict[str, Any]:
    from .embed import Encoder, MODEL_FILES

    directory = Encoder._find(models)
    files = [path.name for path in sorted(directory.iterdir())
             if path.is_file() and (path.name in (*MODEL_FILES, "tokenizer.json")
                                    or path.name.endswith(".onnx_data"))] if directory else []
    encoder = Encoder(models)
    reason = encoder.reason()
    return {"ready": not reason, "dir": str(directory or models / DEFAULT_EMBEDDING),
            "files": files, "reason": reason}


def state(paths: Paths) -> dict[str, Any]:
    """What is installed under this root — the shape ``/api/models`` and ``models list`` use."""
    marker = _llama_state(paths)
    models = []
    if paths.models.is_dir():
        for path in sorted(paths.models.glob("**/*.gguf")):
            models.append({"repo": path.parent.name, "file": path.name, "path": str(path),
                           "size": path.stat().st_size})
    packs = sorted(paths.backends.glob("*/config.yaml")) if paths.backends.exists() else []
    return {
        "root": str(paths.base),
        "llama": marker,
        "models": models,
        "backends": [path.parent.name for path in packs],
        "embedding": embedding_state(paths.models),
        "presets": presets(),
    }


def _print_list(paths: Paths) -> None:
    found = state(paths)
    llama = found["llama"]
    print(f"root: {found['root']}")
    print(f"llama.cpp: {llama.get('build') or '（未安装）'}"
          f"{' -> ' + llama['binary'] if llama.get('binary') else ''}")
    print(f"embedding: {found['embedding']['dir']} ({found['embedding']['reason'] or 'ready'})")
    print(f"models: {len(found['models'])}")
    for model in found["models"]:
        print(f"  {model['repo']}/{model['file']}  {model['size'] / 1e9:.2f} GB")
    print(f"backends: {len(found['backends'])}")
    for name in found["backends"]:
        print(f"  {name}")


def main(argv: Optional[list[str]] = None, *, root: str = "", settings_store=None) -> int:
    from .service_settings import SettingsFile, append_backend, default_root

    parser = argparse.ArgumentParser(prog="eventmem models",
                                     description="安装/查看向量模型、llama.cpp 与判别后端")
    parser.add_argument("command", nargs="?", default="list",
                        choices=("list", "install", "probe", "llama", "embedding", "recommended", "reembed"))
    parser.add_argument("name", nargs="?", default="", help="后端名（也是 pack 目录名）")
    parser.add_argument("--root", default=root or default_root())
    parser.add_argument("--db", default="", help="覆盖数据库路径（用于 reembed）")
    parser.add_argument("--repo", default="")
    parser.add_argument("--quant", default="")
    parser.add_argument("--model-file", default="", help="覆盖 ONNX 仓库内文件路径")
    parser.add_argument("--tokenizer-file", default="", help="覆盖 tokenizer 仓库内文件路径")
    parser.add_argument("--endpoint", default="", help="Hugging Face 源（默认 HF_ENDPOINT 或官方）")
    parser.add_argument("--no-llama", action="store_true", help="跳过 llama.cpp")
    parser.add_argument("--llama-url", default="", help="跳过发行包匹配，直接给一个 URL")
    parser.add_argument("--llama-mirror", default="", help="GitHub Release 下载 URL 的镜像前缀")
    parser.add_argument("--force", action="store_true", help="覆盖已有 pack / 重新下载向量模型")
    parser.add_argument("--auto-activate", action=argparse.BooleanOptionalAction, default=None,
                        help="将 pack 加入 settings.yaml 的 decision.backends（recommended 默认开启）")
    args = parser.parse_args(argv)
    paths = Paths(args.root)
    if args.command == "probe":
        print(json.dumps(probe_hardware(), ensure_ascii=False, indent=2))
        return 0

    store = settings_store if settings_store and Path(settings_store.path).resolve().parent == paths.base.resolve() \
        else SettingsFile(paths.base)
    if args.command in ("list", "embedding", "install", "recommended", "reembed") and Path(store.path).is_file():
        settings = store.load()
        paths = Paths(args.root, settings.models_root, settings.decision.packs_dir)
    else:
        settings = None
    if args.command == "list":
        _print_list(paths)
        return 0
    if args.command == "reembed":
        from dataclasses import replace as _dc_replace
        from .core import EventMem

        eff = settings or store.defaults
        if args.db:
            eff = _dc_replace(eff, db_path=os.path.expanduser(args.db))

        def _on_reembed(info: dict[str, Any]) -> None:
            done = int(info.get("done") or 0)
            total = int(info.get("total") or 0)
            print(f"\rreembed: {done}/{total}", end="", file=sys.stderr, flush=True)

        with EventMem(eff) as mem:
            result = mem.reembed_all(on_progress=_on_reembed)
        if result.get("total"):
            print("", file=sys.stderr)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result.get("ok") else 1
    if args.command == "llama":
        result = install_llama(paths, asset_url=args.llama_url, llama_mirror=args.llama_mirror)
    elif args.command == "embedding":
        result = install_embedding(paths, repo=args.repo, quant=args.quant or "int8", force=args.force,
                                   endpoint=args.endpoint, model_file=args.model_file,
                                   tokenizer_file=args.tokenizer_file)
    else:
        if args.command == "recommended":
            name = "lev"
            result = install_recommended(paths, skip_llama=args.no_llama, llama_url=args.llama_url,
                                         llama_mirror=args.llama_mirror, force=args.force, endpoint=args.endpoint)
        else:
            name = args.name or "lev"
            result = install(paths, name, repo=args.repo or DEFAULT_REPO, quant=args.quant or DEFAULT_QUANT,
                             skip_llama=args.no_llama, llama_url=args.llama_url, force=args.force,
                             llama_mirror=args.llama_mirror, endpoint=args.endpoint)
        activate = args.auto_activate if args.auto_activate is not None else args.command == "recommended"
        if activate:
            from .packs import load_pack

            load_pack(paths.backends / name)
            append_backend(store, settings or store.load(), name)
            result["activated"] = name
            print("已写入 settings.yaml；已运行的 daemon 请用控制台安装或重新加载配置。", file=sys.stderr)
        else:
            print(f"可在控制台或 settings.yaml 的 decision.backends 中加入 {name}。", file=sys.stderr)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
