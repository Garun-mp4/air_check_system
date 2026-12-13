"""Internal network only. No disk spool, image logs or recorded video."""
import asyncio
from concurrent.futures import ThreadPoolExecutor

from fastapi import FastAPI, HTTPException, Request
from detector import Consensus, Detector, MODEL, decode

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
detector = Detector()
history = Consensus()
executor = ThreadPoolExecutor(max_workers=1)
busy = asyncio.Lock()
LIMIT = 512 * 1024


@app.get("/health")
async def health():
    return {"ok": True, "model": MODEL}


def process(data, live):
    return detector.evaluate(decode(data), history if live else None)


@app.post("/frame")
@app.post("/test")
async def evaluate(request: Request):
    if request.headers.get("content-type") != "image/jpeg":
        raise HTTPException(415, "Expected image/jpeg")
    if busy.locked():
        raise HTTPException(429, "Busy, drop frame")
    async with busy:
        data = bytearray()
        try:
            async with asyncio.timeout(3):
                async for chunk in request.stream():
                    if len(data) + len(chunk) > LIMIT:
                        raise HTTPException(413, "Frame too large")
                    data.extend(chunk)
        except TimeoutError:
            raise HTTPException(408, "Frame timed out") from None
        try:
            loop = asyncio.get_running_loop()
            return await loop.run_in_executor(executor, process, data, request.url.path == "/frame")
        except ValueError:
            raise HTTPException(422, "Invalid JPEG") from None
