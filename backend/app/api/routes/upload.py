from fastapi import APIRouter, UploadFile, File, HTTPException
from pathlib import Path
import uuid
import shutil
from app.config import settings
from app.models.schemas import UploadResponse
from app.services.document_extractor import DocumentExtractor, SUPPORTED_EXTENSIONS
from app.core.database import sqlite_db
from app.core.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/api/upload", tags=["Upload"])

doc_extractor = DocumentExtractor()


@router.post("/", response_model=UploadResponse)
async def upload_contract(file: UploadFile = File(...)):
    """
    Upload a contract file for processing.

    Supported formats: PDF (.pdf), Word (.docx, .doc), Excel (.xlsx, .xls), and ZIP archives (.zip)
    """
    logger.info(f"Received upload request: {file.filename}")

    try:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Filename is required")

        ext = Path(file.filename).suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            allowed = ", ".join(e.lstrip(".").upper() for e in SUPPORTED_EXTENSIONS)
            logger.warning(f"Invalid file type uploaded: {file.filename}")
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type. Allowed formats: {allowed}"
            )

        # Generate unique document ID and keep original extension
        doc_id = str(uuid.uuid4())
        upload_path = Path(settings.UPLOAD_DIR) / f"{doc_id}{ext}"

        with open(upload_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        file_size = upload_path.stat().st_size
        logger.info(f"File saved: {upload_path} ({file_size} bytes)")

        # Validate file integrity & size
        is_valid, error_msg = doc_extractor.validate_file(
            str(upload_path),
            max_size_mb=settings.MAX_FILE_SIZE_MB
        )

        if not is_valid:
            upload_path.unlink(missing_ok=True)
            logger.error(f"File validation failed: {error_msg}")
            raise HTTPException(status_code=400, detail=error_msg)

        # Quick extraction to verify readable text and unit count
        _, num_units, success = doc_extractor.extract_text(str(upload_path))

        if not success:
            upload_path.unlink(missing_ok=True)
            logger.error(f"Failed to extract text from file: {doc_id}")
            raise HTTPException(
                status_code=400,
                detail=f"Failed to extract readable text from {ext.lstrip('.').upper()} file. File may be corrupted, password-protected, or scanned."
            )

        # Save document metadata to database
        conn = sqlite_db.get_connection()
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO documents (doc_id, filename, num_pages, status) VALUES (?, ?, ?, ?)",
            (doc_id, file.filename, num_units, "uploaded")
        )
        conn.commit()
        conn.close()

        unit_label = {
            ".xlsx": "sheet(s)",
            ".xls": "sheet(s)",
            ".zip": "section(s)",
        }.get(ext, "page(s)")

        file_type = ext.lstrip(".").upper()
        logger.info(f"Document uploaded successfully: {doc_id} ({file_type}, {num_units} {unit_label})")

        return UploadResponse(
            doc_id=doc_id,
            filename=file.filename,
            file_size=file_size,
            file_type=file_type,
            num_pages=num_units,
            status="uploaded",
            message=f"{file_type} uploaded successfully. {num_units} {unit_label} detected."
        )

    except HTTPException:
        raise

    except Exception as e:
        logger.error(f"Upload failed: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")
