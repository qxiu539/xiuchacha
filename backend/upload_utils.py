"""Image upload validation, EXIF orientation normalization, and OCR resizing."""

from __future__ import annotations

import warnings
from io import BytesIO

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES, _positive_int_env

SUPPORTED_IMAGE_FORMATS: dict[str, tuple[str, str]] = {
    "PNG": ("image/png", ".png"),
    "JPEG": ("image/jpeg", ".jpg"),
    "WEBP": ("image/webp", ".webp"),
}

OCR_MAX_EDGE = _positive_int_env("OCR_MAX_EDGE", 1600)
_EXIF_ORIENTATION_TAG = 274
_TRANSFORMABLE_ORIENTATIONS = {2, 3, 4, 5, 6, 7, 8}


def normalize_exif_orientation(image_bytes: bytes, image_format: str) -> bytes:
    """Apply EXIF orientation transpose only when orientation is in 2..8.

    Leaves images without orientation or with orientation == 1 byte-identical
    so sample PNG SHA-256 hashes remain unchanged.
    """
    fmt = (image_format or "").upper()
    with Image.open(BytesIO(image_bytes)) as img:
        orientation = img.getexif().get(_EXIF_ORIENTATION_TAG)
        if orientation not in _TRANSFORMABLE_ORIENTATIONS:
            return image_bytes

        transposed = ImageOps.exif_transpose(img)
        output = BytesIO()
        if fmt == "JPEG":
            if transposed.mode != "RGB":
                transposed = transposed.convert("RGB")
            transposed.save(output, format="JPEG", quality=92, optimize=True)
        elif fmt == "PNG":
            transposed.save(output, format="PNG", optimize=True)
        elif fmt == "WEBP":
            if transposed.mode not in ("RGB", "RGBA"):
                target_mode = "RGBA" if "A" in transposed.getbands() else "RGB"
                transposed = transposed.convert(target_mode)
            transposed.save(output, format="WEBP", quality=90)
        else:
            return image_bytes
        return output.getvalue()


async def read_and_validate_upload(
    file: UploadFile,
    *,
    max_upload_bytes: int = MAX_UPLOAD_BYTES,
    max_image_pixels: int = MAX_IMAGE_PIXELS,
) -> tuple[bytes, str, str]:
    """Read a bounded upload and return normalized bytes, verified MIME type, and suffix."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(min(64 * 1024, max_upload_bytes + 1 - total))
        if not chunk:
            break
        total += len(chunk)
        if total > max_upload_bytes:
            raise HTTPException(status_code=413, detail="图片超过允许的文件大小")
        chunks.append(chunk)

    image_bytes = b"".join(chunks)
    if not image_bytes:
        raise HTTPException(status_code=422, detail="上传的图片为空")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_bytes)) as image:
                image_format = (image.format or "").upper()
                width, height = image.size
                image.verify()
    except (
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise HTTPException(status_code=422, detail="图片文件无效或已损坏") from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise HTTPException(status_code=415, detail="仅支持 PNG、JPEG 和 WebP 图片")
    if width <= 0 or height <= 0 or width * height > max_image_pixels:
        raise HTTPException(status_code=413, detail="图片像素总数超过允许上限")

    mime_type, suffix = SUPPORTED_IMAGE_FORMATS[image_format]
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_bytes)) as img:
                img.load()
    except (
        OSError,
        ValueError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise HTTPException(status_code=422, detail="图片解码失败，请重新拍摄") from exc

    image_bytes = normalize_exif_orientation(image_bytes, image_format)
    return image_bytes, mime_type, suffix


def prepare_image_for_ocr(
    image_bytes: bytes,
    mime_type: str = "image/png",
    max_edge: int = OCR_MAX_EDGE,
) -> tuple[bytes, str]:
    """Rotate by EXIF if needed and downscale oversized images before OCR API calls."""
    with Image.open(BytesIO(image_bytes)) as img:
        orientation = img.getexif().get(_EXIF_ORIENTATION_TAG)
        needs_rotate = orientation in _TRANSFORMABLE_ORIENTATIONS
        needs_resize = max_edge > 0 and max(img.width, img.height) > max_edge
        if not needs_rotate and not needs_resize:
            return image_bytes, mime_type

        if needs_rotate:
            img = ImageOps.exif_transpose(img)
        if max_edge > 0 and max(img.width, img.height) > max_edge:
            img.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)

        output = BytesIO()
        if "A" in img.getbands():
            img.save(output, format="PNG", optimize=True)
            return output.getvalue(), "image/png"

        if img.mode != "RGB":
            img = img.convert("RGB")
        img.save(output, format="JPEG", quality=88, optimize=True)
        return output.getvalue(), "image/jpeg"
