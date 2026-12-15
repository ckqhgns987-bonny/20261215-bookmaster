"""
마크다운(.md) 리포트를 보고서용 워드(.docx) 문서로 변환하는 스크립트
==================================================================
판매가중치_산출근거_리포트.md 파일을 읽어 제목, 표, 인용구, 수식, 목록, 강조 서식(**볼드**)을
깔끔하게 적용한 판매가중치_산출근거_리포트.docx 파일로 생성합니다.
"""

import re
from pathlib import Path
from typing import List

from docx import Document
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor


FONT_NAME = "맑은 고딕"
NAVY_COLOR = RGBColor(0x1B, 0x36, 0x5D)
DARK_TEXT = RGBColor(0x22, 0x22, 0x22)
MUTED_TEXT = RGBColor(0x55, 0x55, 0x55)


def set_run_font(run, font_name: str = FONT_NAME, size_pt: float = 10.0, bold: bool = False, italic: bool = False, color: RGBColor = DARK_TEXT) -> None:
    """한글과 영문 모두 맑은 고딕이 일관되게 적용되도록 런(Run) 폰트를 설정합니다."""
    run.font.name = font_name
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.italic = italic
    run.font.color.rgb = color
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:eastAsia"), font_name)
    rFonts.set(qn("w:ascii"), font_name)
    rFonts.set(qn("w:hAnsi"), font_name)


def add_formatted_runs(paragraph, text: str, size_pt: float = 10.0, base_bold: bool = False, color: RGBColor = DARK_TEXT) -> None:
    """
    마크다운 인라인 서식(**볼드**, *이탤릭*, `코드`) 및 <br> 줄바꿈을 파싱해
    문단에 서식이 적용된 텍스트를 추가합니다.
    """
    # <br> 태그를 실제 줄바꿈으로 분리
    segments = re.split(r"<br\s*/?>", text)
    token_pattern = re.compile(r"(\*\*.*?\*\*|\*[^*]+?\*|`[^`]+?`)")

    for seg_idx, segment in enumerate(segments):
        if seg_idx > 0:
            paragraph.add_run().add_break()

        pos = 0
        for match in token_pattern.finditer(segment):
            if match.start() > pos:
                plain = segment[pos : match.start()]
                r = paragraph.add_run(plain)
                set_run_font(r, size_pt=size_pt, bold=base_bold, color=color)

            token = match.group(0)
            if token.startswith("**") and token.endswith("**"):
                r = paragraph.add_run(token[2:-2])
                set_run_font(r, size_pt=size_pt, bold=True, color=color)
            elif token.startswith("*") and token.endswith("*"):
                r = paragraph.add_run(token[1:-1])
                set_run_font(r, size_pt=size_pt, bold=base_bold, italic=True, color=color)
            elif token.startswith("`") and token.endswith("`"):
                r = paragraph.add_run(token[1:-1])
                set_run_font(r, size_pt=size_pt - 0.5, bold=base_bold, color=NAVY_COLOR)

            pos = match.end()

        if pos < len(segment):
            r = paragraph.add_run(segment[pos:])
            set_run_font(r, size_pt=size_pt, bold=base_bold, color=color)


def set_cell_shading(cell, fill_hex: str) -> None:
    """표 셀의 배경색을 설정합니다."""
    shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    cell._tc.get_or_add_tcPr().append(shading)


def set_cell_margins(cell, top: int = 80, bottom: int = 80, left: int = 110, right: int = 110) -> None:
    """표 셀 내부 여백(dxa 단위)을 설정해 가독성을 높입니다."""
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = OxmlElement("w:tcMar")
    for side, val in [("top", top), ("bottom", bottom), ("left", left), ("right", right)]:
        node = OxmlElement(f"w:{side}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tcMar.append(node)
    tcPr.append(tcMar)


def set_table_borders(table, color: str = "CCCCCC") -> None:
    """표 전체에 깔끔한 얇은 테두리를 적용합니다."""
    tblPr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'<w:top w:val="single" w:sz="6" w:space="0" w:color="1B365D"/>'
        f'<w:bottom w:val="single" w:sz="6" w:space="0" w:color="1B365D"/>'
        f'<w:insideH w:val="single" w:sz="4" w:space="0" w:color="{color}"/>'
        f'<w:left w:val="none"/>'
        f'<w:right w:val="none"/>'
        f'<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E6EC"/>'
        f"</w:tblBorders>"
    )
    tblPr.append(borders)


def add_markdown_table(doc: Document, table_lines: List[str]) -> None:
    """마크다운 표 문자열 리스트를 Word 표로 변환합니다."""
    parsed_rows = []
    alignments = []

    for idx, line in enumerate(table_lines):
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if idx == 1 and all(re.match(r"^:?-{3,}:?$", c) for c in cells):
            # 정렬 행(:---, :---:, ---:) 파싱
            for c in cells:
                if c.startswith(":") and c.endswith(":"):
                    alignments.append(WD_ALIGN_PARAGRAPH.CENTER)
                elif c.endswith(":"):
                    alignments.append(WD_ALIGN_PARAGRAPH.RIGHT)
                else:
                    alignments.append(WD_ALIGN_PARAGRAPH.LEFT)
            continue
        parsed_rows.append(cells)

    if not parsed_rows:
        return

    num_cols = len(parsed_rows[0])
    table = doc.add_table(rows=len(parsed_rows), cols=num_cols)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(table)

    for row_idx, row_data in enumerate(parsed_rows):
        row = table.rows[row_idx]
        for col_idx in range(num_cols):
            cell_text = row_data[col_idx] if col_idx < len(row_data) else ""
            cell = row.cells[col_idx]
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_margins(cell)

            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(1)
            p.paragraph_format.line_spacing = 1.15

            if row_idx == 0:
                # 헤더 행: 진한 네이비 배경 + 흰색 볼드 글씨
                set_cell_shading(cell, "1B365D")
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                add_formatted_runs(p, cell_text, size_pt=9.0, base_bold=True, color=RGBColor(0xFF, 0xFF, 0xFF))
            else:
                # 짝수/홀수 행 교차 배경색으로 가독성 향상
                if row_idx % 2 == 0:
                    set_cell_shading(cell, "F5F7FA")
                if col_idx < len(alignments):
                    p.alignment = alignments[col_idx]
                add_formatted_runs(p, cell_text, size_pt=8.8, color=DARK_TEXT)

    # 표 하단 여백용 빈 줄
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(0)
    spacer.paragraph_format.space_after = Pt(4)


def add_callout_box(doc: Document, quote_lines: List[str]) -> None:
    """마크다운 인용구(>)를 왼쪽 강조선이 있는 콜아웃 박스로 렌더링합니다."""
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = table.cell(0, 0)
    set_cell_shading(cell, "F0F4F8")
    set_cell_margins(cell, top=120, bottom=120, left=180, right=160)

    tcPr = cell._tc.get_or_add_tcPr()
    borders = parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        f'<w:left w:val="single" w:sz="18" w:space="0" w:color="1B365D"/>'
        f'<w:top w:val="none"/><w:right w:val="none"/><w:bottom w:val="none"/>'
        f"</w:tcBorders>"
    )
    tcPr.append(borders)

    p = cell.paragraphs[0]
    p.paragraph_format.line_spacing = 1.25
    joined = "<br>".join(line.lstrip(">").strip() for line in quote_lines)
    add_formatted_runs(p, joined, size_pt=9.5, color=DARK_TEXT)

    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(0)
    spacer.paragraph_format.space_after = Pt(4)


def convert_markdown_to_docx(md_path: Path, docx_path: Path) -> None:
    """마크다운 파일을 읽어 워드 문서(.docx)로 변환·저장합니다."""
    lines = md_path.read_text(encoding="utf-8").splitlines()

    doc = Document()

    # 페이지 여백 설정 (A4 보고서 표준)
    for section in doc.sections:
        section.top_margin = Cm(2.0)
        section.bottom_margin = Cm(2.0)
        section.left_margin = Cm(2.0)
        section.right_margin = Cm(2.0)

    # 기본 Normal 스타일 폰트 설정
    normal_style = doc.styles["Normal"]
    normal_style.font.name = FONT_NAME
    normal_style.font.size = Pt(10)
    normal_style._element.rPr.rFonts.set(qn("w:eastAsia"), FONT_NAME)

    i = 0
    while i < len(lines):
        raw_line = lines[i]
        stripped = raw_line.strip()

        # 빈 줄 또는 수평선(---) 건너뛰기
        if not stripped or stripped == "---":
            i += 1
            continue

        # 1) 대제목 (# )
        if stripped.startswith("# "):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(10)
            add_formatted_runs(p, stripped[2:].strip(), size_pt=17.0, base_bold=True, color=NAVY_COLOR)
            # 제목 아래 구분선 추가
            pBdr = parse_xml(
                f'<w:pBdr {nsdecls("w")}>'
                f'<w:bottom w:val="single" w:sz="12" w:space="6" w:color="1B365D"/>'
                f"</w:pBdr>"
            )
            p._p.get_or_add_pPr().append(pBdr)
            i += 1
            continue

        # 2) 중제목 (## )
        if stripped.startswith("## "):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(12)
            p.paragraph_format.space_after = Pt(6)
            add_formatted_runs(p, stripped[3:].strip(), size_pt=12.5, base_bold=True, color=NAVY_COLOR)
            i += 1
            continue

        # 2-1) 소제목 (### )
        if stripped.startswith("### "):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(8)
            p.paragraph_format.space_after = Pt(4)
            add_formatted_runs(p, stripped[4:].strip(), size_pt=10.8, base_bold=True, color=NAVY_COLOR)
            i += 1
            continue

        # 2-2) 하위 소제목 (#### )
        if stripped.startswith("#### "):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(6)
            p.paragraph_format.space_after = Pt(3)
            add_formatted_runs(p, stripped[5:].strip(), size_pt=10.2, base_bold=True, color=DARK_TEXT)
            i += 1
            continue

        # 3) 수식 블록 ($$ ... $$)
        if stripped.startswith("$$") and stripped.endswith("$$"):
            formula_readable = (
                "월간 도서판매량 = 도서관 대출건수 × 지점 월간 환산계수(0.18 ~ 0.22) × 카테고리별 판매 가중치"
            )
            table = doc.add_table(rows=1, cols=1)
            table.alignment = WD_TABLE_ALIGNMENT.CENTER
            cell = table.cell(0, 0)
            set_cell_shading(cell, "F5F7FA")
            set_cell_margins(cell, top=100, bottom=100, left=140, right=140)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            r = p.add_run(formula_readable)
            set_run_font(r, size_pt=10.0, bold=True, color=NAVY_COLOR)
            spacer = doc.add_paragraph()
            spacer.paragraph_format.space_after = Pt(4)
            i += 1
            continue

        # 4) 표 블록 (| ... |)
        if stripped.startswith("|") and stripped.endswith("|"):
            table_lines = []
            while i < len(lines) and lines[i].strip().startswith("|") and lines[i].strip().endswith("|"):
                table_lines.append(lines[i])
                i += 1
            add_markdown_table(doc, table_lines)
            continue

        # 5) 인용구 블록 (> ...)
        if stripped.startswith(">"):
            quote_lines = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote_lines.append(lines[i])
                i += 1
            add_callout_box(doc, quote_lines)
            continue

        # 6) 번호 목록 (1. ...)
        if re.match(r"^\d+\.\s+", stripped):
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.4)
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.2
            add_formatted_runs(p, stripped, size_pt=10.0, color=DARK_TEXT)
            i += 1
            continue

        # 7) 들여쓰기 불릿 목록 (   - ...)
        if stripped.startswith("- "):
            p = doc.add_paragraph()
            indent_cm = 1.0 if raw_line.startswith("   ") or raw_line.startswith("  ") else 0.5
            p.paragraph_format.left_indent = Cm(indent_cm)
            p.paragraph_format.first_line_indent = Cm(-0.35)
            p.paragraph_format.space_before = Pt(1.5)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.2
            bullet_run = p.add_run("• ")
            set_run_font(bullet_run, size_pt=9.5, bold=True, color=NAVY_COLOR)
            add_formatted_runs(p, stripped[2:].strip(), size_pt=9.5, color=DARK_TEXT)
            i += 1
            continue

        # 8) 일반 본문 문단
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.line_spacing = 1.25
        add_formatted_runs(p, stripped, size_pt=10.0, color=DARK_TEXT)
        i += 1

    doc.save(str(docx_path))
    print(f"[변환 완료] 워드 문서가 생성되었습니다: {docx_path}")


if __name__ == "__main__":
    base_dir = Path(__file__).resolve().parent
    convert_markdown_to_docx(
        md_path=base_dir / "판매가중치_산출근거_리포트.md",
        docx_path=base_dir / "판매가중치_산출근거_리포트.docx",
    )
