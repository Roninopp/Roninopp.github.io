import re
import shutil
import tempfile
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, HttpUrl
import yt_dlp

app = FastAPI(title="Ronin Media Downloader API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Tighten to your domain in production
    allow_methods=["POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Media-Title"],
)

ALLOWED_HOSTS = {
    "youtube.com", "www.youtube.com", "m.youtube.com",
    "music.youtube.com", "youtu.be",
    "instagram.com", "www.instagram.com",
}


class DownloadRequest(BaseModel):
    url: HttpUrl
    mode: Literal["audio", "reel"] = "audio"


def safe_filename(name: str) -> str:
    cleaned = re.sub(r'[\\/*?:"<>|]+', "", name).strip()
    return (cleaned[:80] or "media").replace(" ", "_")


def cleanup_dir(path: str) -> None:
    shutil.rmtree(path, ignore_errors=True)


@app.post("/api/download")
def download_media(req: DownloadRequest, background_tasks: BackgroundTasks):
    parsed = urlparse(str(req.url))
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        raise HTTPException(status_code=400, detail="Unsupported domain. Use YouTube/YT Music or Instagram.")

    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=500, detail="ffmpeg is not installed on the server.")

    tmp_dir = tempfile.mkdtemp(prefix="ronin_dl_")
    background_tasks.add_task(cleanup_dir, tmp_dir)

    out_tmpl = str(Path(tmp_dir) / "%(title).80s.%(ext)s")

    if req.mode == "audio":
        ydl_opts = {
            "format": "bestaudio/best",
            "outtmpl": out_tmpl,
            "noplaylist": True,
            "quiet": True,
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "192",
                }
            ],
        }
    else:
        # Reel / Video: merge best video+audio and transcode to H.264/AAC MP4 for browser playback
        ydl_opts = {
            "format": "bv*+ba/b",
            "outtmpl": out_tmpl,
            "noplaylist": True,
            "quiet": True,
            "merge_output_format": "mp4",
            "postprocessor_args": {
                "ffmpeg": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k"]
            },
        }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(str(req.url), download=True)
            title = info.get("title") or "downloaded_media"
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"yt-dlp failed: {exc}")

    expected_ext = ".mp3" if req.mode == "audio" else ".mp4"
    files = list(Path(tmp_dir).glob(f"*{expected_ext}"))
    if not files:
        # Fallback to any produced file
        all_files = [p for p in Path(tmp_dir).iterdir() if p.is_file()]
        if not all_files:
            raise HTTPException(status_code=500, detail="Output file was not created.")
        target_file = all_files[0]
    else:
        target_file = files[0]

    download_name = f"{safe_filename(title)}{target_file.suffix}"
    media_type = "audio/mpeg" if target_file.suffix == ".mp3" else "video/mp4"

    return FileResponse(
        path=str(target_file),
        media_type=media_type,
        filename=download_name,
        headers={"X-Media-Title": safe_filename(title)},
    )
