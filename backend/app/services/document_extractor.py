import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from docx import Document as DocxDocument
import openpyxl
import xlrd

from app.core.logger import get_logger
from app.services.pdf_extractor import PDFExtractor
from app.utils.text_processing import TextProcessor

logger = get_logger(__name__)

SUPPORTED_EXTENSIONS = (".pdf", ".docx", ".doc", ".xlsx", ".xls", ".zip")
INNER_ZIP_EXTENSIONS = (".pdf", ".docx", ".doc", ".xlsx", ".xls", ".txt", ".csv")
MAX_ZIP_FILES = 25
MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024  # 100 MB safety cap


class DocumentExtractor:
    """
    Unified multi-format document extractor supporting:
    - PDF (.pdf) via pdfminer.six (PDFExtractor)
    - Word (.docx) via python-docx (paragraphs + tables)
    - Legacy Word (.doc) via text/RTF extraction fallback
    - Excel (.xlsx) via openpyxl (all sheets)
    - Legacy Excel (.xls) via xlrd (all sheets)
    - ZIP archives (.zip) combining all supported documents inside
    """

    def __init__(self):
        self.pdf_extractor = PDFExtractor()
        self.text_processor = TextProcessor()

    @staticmethod
    def get_extension(filename_or_path: str) -> str:
        return Path(filename_or_path).suffix.lower()

    @classmethod
    def is_supported(cls, filename: str) -> bool:
        return cls.get_extension(filename) in SUPPORTED_EXTENSIONS

    @staticmethod
    def find_uploaded_file(upload_dir: str, doc_id: str) -> Optional[Path]:
        """Locate an uploaded document by doc_id across all supported extensions."""
        base = Path(upload_dir)
        for ext in SUPPORTED_EXTENSIONS:
            candidate = base / f"{doc_id}{ext}"
            if candidate.exists():
                return candidate
        return None

    def validate_file(
        self, file_path: str, max_size_mb: int = 25
    ) -> Tuple[bool, Optional[str]]:
        """Validate file existence, format, size, and structural integrity."""
        path = Path(file_path)
        if not path.exists():
            return False, "File does not exist"

        ext = path.suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            allowed = ", ".join(e.lstrip(".").upper() for e in SUPPORTED_EXTENSIONS)
            return False, f"Unsupported file format '{ext}'. Allowed: {allowed}"

        file_size_mb = path.stat().st_size / (1024 * 1024)
        if file_size_mb > max_size_mb:
            return (
                False,
                f"File size ({file_size_mb:.2f} MB) exceeds limit ({max_size_mb} MB)",
            )

        if path.stat().st_size == 0:
            return False, "Uploaded file is empty"

        try:
            if ext == ".pdf":
                return self.pdf_extractor.validate_pdf(str(path), max_size_mb=max_size_mb)

            if ext == ".docx":
                doc = DocxDocument(str(path))
                _ = len(doc.paragraphs)
                return True, None

            if ext == ".doc":
                # Check if readable (RTF, plain text, or OLE binary with ASCII/UTF-16 text)
                raw = path.read_bytes()
                if len(raw) < 16:
                    return False, "DOC file appears to be empty or corrupted"
                return True, None

            if ext == ".xlsx":
                wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
                has_sheets = len(wb.sheetnames) > 0
                wb.close()
                if not has_sheets:
                    return False, "Excel workbook contains no sheets"
                return True, None

            if ext == ".xls":
                wb = xlrd.open_workbook(str(path))
                if wb.nsheets == 0:
                    return False, "Excel workbook contains no sheets"
                return True, None

            if ext == ".zip":
                if not zipfile.is_zipfile(str(path)):
                    return False, "File is not a valid ZIP archive"
                with zipfile.ZipFile(str(path), "r") as zf:
                    members = self._list_supported_zip_members(zf)
                    if not members:
                        return (
                            False,
                            "ZIP archive does not contain any supported files (PDF, DOCX, DOC, XLSX, XLS, TXT, CSV)",
                        )
                    if len(members) > MAX_ZIP_FILES:
                        return (
                            False,
                            f"ZIP archive has too many supported files ({len(members)}). Maximum allowed is {MAX_ZIP_FILES}.",
                        )
                    total_uncompressed = sum(info.file_size for info in members)
                    if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                        return (
                            False,
                            "ZIP archive uncompressed content exceeds 100 MB safety limit",
                        )
                return True, None

        except Exception as e:
            logger.error(f"Validation failed for {file_path}: {str(e)}")
            return False, f"Invalid or corrupted {ext.lstrip('.').upper()} file: {str(e)}"

        return True, None

    def extract_text(self, file_path: str) -> Tuple[str, int, bool]:
        """Extract clean text, unit count (pages/sheets/files), and success flag."""
        text, _, count, ok = self.extract_text_with_page_mapping(file_path)
        return text, count, ok

    def extract_text_with_page_mapping(
        self, file_path: str
    ) -> Tuple[str, Dict[int, int], int, bool]:
        """
        Extract text with character-to-unit mapping:
        - PDF: page number
        - DOCX/DOC: estimated page / section number
        - XLSX/XLS: sheet index (1-based)
        - ZIP: sequential unit across contained files
        """
        ext = Path(file_path).suffix.lower()
        logger.info(f"Extracting text ({ext.lstrip('.').upper()}) from: {file_path}")

        try:
            if ext == ".pdf":
                return self.pdf_extractor.extract_text_with_page_mapping(file_path)
            if ext == ".docx":
                return self._extract_docx(file_path)
            if ext == ".doc":
                return self._extract_doc(file_path)
            if ext == ".xlsx":
                return self._extract_xlsx(file_path)
            if ext == ".xls":
                return self._extract_xls(file_path)
            if ext == ".zip":
                return self._extract_zip(file_path)
            if ext in (".txt", ".csv"):
                return self._extract_plain_text(file_path)

            logger.error(f"Unsupported extension for extraction: {ext}")
            return "", {}, 0, False
        except Exception as e:
            logger.error(f"Failed to extract text from {file_path}: {str(e)}", exc_info=True)
            return "", {}, 0, False

    def _build_mapping_from_sections(
        self, sections: List[str]
    ) -> Tuple[str, Dict[int, int], int, bool]:
        """Concatenate cleaned section strings and map char offsets to 1-based unit numbers."""
        full_text = ""
        char_map: Dict[int, int] = {}
        unit_idx = 0

        for raw_section in sections:
            cleaned = self.text_processor.clean_text(raw_section)
            if not cleaned:
                continue
            unit_idx += 1
            if full_text:
                char_map[len(full_text)] = unit_idx
                full_text += "\n"
            start = len(full_text)
            for i in range(len(cleaned)):
                char_map[start + i] = unit_idx
            full_text += cleaned

        if len(full_text.strip()) < 20:
            return "", {}, 0, False

        return full_text, char_map, max(unit_idx, 1), True

    def _extract_docx(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        doc = DocxDocument(file_path)
        blocks: List[str] = []

        # Preserve document reading order across paragraphs and tables
        from docx.document import Document as _Doc
        from docx.oxml.table import CT_Tbl
        from docx.oxml.text.paragraph import CT_P
        from docx.table import Table
        from docx.text.paragraph import Paragraph

        def iter_block_items(parent: _Doc):
            for child in parent.element.body.iterchildren():
                if isinstance(child, CT_P):
                    yield Paragraph(child, parent)
                elif isinstance(child, CT_Tbl):
                    yield Table(child, parent)

        for block in iter_block_items(doc):
            if isinstance(block, Paragraph):
                txt = block.text.strip()
                if txt:
                    blocks.append(txt)
            elif isinstance(block, Table):
                for row in block.rows:
                    cells = [c.text.strip().replace("\n", " ") for c in row.cells if c.text.strip()]
                    if cells:
                        blocks.append(" | ".join(cells))

        # Group into ~3,000-character pseudo-pages so page numbers stay meaningful
        pages: List[str] = []
        current: List[str] = []
        current_len = 0
        for b in blocks:
            if current and current_len + len(b) > 3000:
                pages.append(" ".join(current))
                current = [b]
                current_len = len(b)
            else:
                current.append(b)
                current_len += len(b)
        if current:
            pages.append(" ".join(current))

        return self._build_mapping_from_sections(pages)

    def _extract_doc(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        """Extract text from legacy .doc, RTF-disguised .doc, or UTF-8/UTF-16 fallback."""
        raw = Path(file_path).read_bytes()

        # Case 1: Actually a DOCX zip container renamed to .doc
        if raw[:2] == b"PK":
            try:
                return self._extract_docx(file_path)
            except Exception:
                pass

        # Case 2: RTF saved with .doc extension
        if raw.lstrip().startswith(b"{\\rtf"):
            decoded = raw.decode("latin-1", errors="ignore")
            text = re.sub(r"\\[a-zA-Z]+-?\d* ?", " ", decoded)
            text = re.sub(r"[{}]", " ", text)
            return self._build_mapping_from_sections([text])

        # Case 3: Plain text saved with .doc extension
        try:
            text_utf8 = raw.decode("utf-8")
            if sum(1 for ch in text_utf8 if ch.isprintable() or ch.isspace()) / max(len(text_utf8), 1) > 0.9:
                return self._build_mapping_from_sections([text_utf8])
        except UnicodeDecodeError:
            pass

        # Case 4: Legacy Word 97-2003 OLE binary — extract readable ASCII / UTF-16LE runs
        utf16_runs = re.findall(rb"(?:[ -~\r\n\t]\x00){15,}", raw)
        ascii_runs = re.findall(rb"[ -~\r\n\t]{20,}", raw)
        chunks: List[str] = []
        for run in utf16_runs:
            decoded = run.decode("utf-16le", errors="ignore").strip()
            if decoded and not decoded.startswith(("Root Entry", "WordDocument", "SummaryInformation")):
                chunks.append(decoded)
        if len(" ".join(chunks)) < 150:
            for run in ascii_runs:
                decoded = run.decode("latin-1", errors="ignore").strip()
                if any(ch.isalpha() for ch in decoded) and not decoded.startswith(("Microsoft", "Normal.dot", "Times New Roman")):
                    chunks.append(decoded)

        return self._build_mapping_from_sections(chunks)

    def _extract_xlsx(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        wb = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
        sections: List[str] = []
        try:
            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]
                rows_text: List[str] = [f"Sheet: {sheet_name}"]
                for row in ws.iter_rows(values_only=True):
                    vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                    if vals:
                        rows_text.append(" | ".join(vals))
                if len(rows_text) > 1:
                    sections.append(" ".join(rows_text))
        finally:
            wb.close()

        return self._build_mapping_from_sections(sections)

    def _extract_xls(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        wb = xlrd.open_workbook(file_path)
        sections: List[str] = []
        for sheet_idx in range(wb.nsheets):
            ws = wb.sheet_by_index(sheet_idx)
            rows_text: List[str] = [f"Sheet: {ws.name}"]
            for r in range(ws.nrows):
                vals = [str(ws.cell_value(r, c)).strip() for c in range(ws.ncols) if str(ws.cell_value(r, c)).strip()]
                if vals:
                    rows_text.append(" | ".join(vals))
            if len(rows_text) > 1:
                sections.append(" ".join(rows_text))

        return self._build_mapping_from_sections(sections)

    def _extract_plain_text(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        raw = Path(file_path).read_bytes()
        text = raw.decode("utf-8", errors="ignore")
        return self._build_mapping_from_sections([text])

    @staticmethod
    def _list_supported_zip_members(zf: zipfile.ZipFile) -> List[zipfile.ZipInfo]:
        members: List[zipfile.ZipInfo] = []
        for info in zf.infolist():
            if info.is_dir():
                continue
            name = info.filename
            # Skip macOS metadata / hidden files / path traversal entries
            if name.startswith("__MACOSX/") or "/__MACOSX/" in name:
                continue
            base_name = Path(name).name
            if not base_name or base_name.startswith(".") or base_name.startswith("~$"):
                continue
            if Path(base_name).suffix.lower() in INNER_ZIP_EXTENSIONS:
                members.append(info)
        return members

    def _extract_zip(self, file_path: str) -> Tuple[str, Dict[int, int], int, bool]:
        sections: List[str] = []
        temp_dir = Path(tempfile.mkdtemp(prefix="contractiq_zip_"))
        try:
            with zipfile.ZipFile(file_path, "r") as zf:
                members = self._list_supported_zip_members(zf)
                total_bytes = 0
                for idx, info in enumerate(members[:MAX_ZIP_FILES], start=1):
                    total_bytes += info.file_size
                    if total_bytes > MAX_ZIP_UNCOMPRESSED_BYTES:
                        logger.warning("ZIP uncompressed size limit reached; stopping extraction")
                        break
                    # Extract safely using flat temp filename to prevent zip-slip
                    safe_name = f"{idx:03d}_{Path(info.filename).name}"
                    target_path = temp_dir / safe_name
                    with zf.open(info, "r") as src, open(target_path, "wb") as dst:
                        shutil.copyfileobj(src, dst)

                    inner_text, _, _, ok = self.extract_text_with_page_mapping(str(target_path))
                    if ok and inner_text.strip():
                        sections.append(f"[Document: {Path(info.filename).name}] {inner_text}")
                    else:
                        logger.warning(f"Skipped unreadable file inside ZIP: {info.filename}")
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

        return self._build_mapping_from_sections(sections)
