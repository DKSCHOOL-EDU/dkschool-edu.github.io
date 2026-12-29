#!/usr/bin/env python3
"""
DKSCHOOL Auto Book Publisher (v91)
Tự động quét thư mục books/*.pdf -> dựng ảnh bìa A4 .webp (540px),
đếm số trang, trích xuất mục lục PDF gốc (bookmarks) và cập nhật books/catalog.json.
Giữ nguyên mọi thông tin bạn đã chỉnh tay (title, category, tags, description, featured...).
"""
import io, os, re, json, glob, logging
from datetime import date
import pypdf, pypdfium2
from PIL import Image

logging.getLogger("pypdf").setLevel(logging.ERROR)

BOOKS_DIR = "books"
CATALOG_PATH = os.path.join(BOOKS_DIR, "catalog.json")


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return s or "book"


def extract_toc(reader: pypdf.PdfReader, total_pages: int):
    out = []
    def walk(items, lvl=0):
        for it in items:
            if isinstance(it, list):
                walk(it, lvl + 1)
            else:
                title = re.sub(r"\s+", " ", str(getattr(it, "title", "") or "").strip())
                if not title:
                    continue
                try:
                    pno = reader.get_destination_page_number(it) + 1
                except Exception:
                    pno = None
                if pno and 1 <= pno <= total_pages:
                    out.append({"level": min(lvl, 2), "title": title, "page": pno})
    if reader.outline:
        walk(reader.outline, 0)
    return out


def render_cover_webp(pdf_path: str, out_webp: str):
    doc = pypdfium2.PdfDocument(pdf_path)
    im = doc[0].render(scale=1.2).to_pil().convert("RGB")
    doc.close()
    if im.width > 540:
        im = im.resize((540, int(im.height * 540 / im.width)), Image.LANCZOS)
    im.save(out_webp, format="WEBP", quality=86, method=4)


def main():
    os.makedirs(BOOKS_DIR, exist_ok=True)
    if os.path.exists(CATALOG_PATH):
        with open(CATALOG_PATH, "r", encoding="utf-8") as f:
            catalog = json.load(f)
    else:
        catalog = {"version": str(date.today()), "publisher": "DKSchool", "books": []}

    existing_by_pdf = {}
    for b in catalog.get("books", []):
        if b.get("pdfUrl"):
            existing_by_pdf[b["pdfUrl"].replace("\\", "/")] = b

    pdf_files = sorted(glob.glob(os.path.join(BOOKS_DIR, "*.pdf")))
    updated = False

    for pdf_path in pdf_files:
        rel_pdf = pdf_path.replace("\\", "/")
        stem = os.path.splitext(os.path.basename(pdf_path))[0]
        cover_rel = f"{BOOKS_DIR}/{slugify(stem)}-cover.webp"

        reader = pypdf.PdfReader(pdf_path)
        num_pages = len(reader.pages)
        size_mb = round(os.path.getsize(pdf_path) / (1024 * 1024), 2)
        toc = extract_toc(reader, num_pages)
        meta_title = str((reader.metadata or {}).get("/Title") or "").strip()
        meta_author = str((reader.metadata or {}).get("/Author") or "").strip() or "Phạm Lê Trường Khánh"

        if rel_pdf in existing_by_pdf:
            b = existing_by_pdf[rel_pdf]
            if not b.get("coverImage") or not os.path.exists(b["coverImage"]):
                render_cover_webp(pdf_path, cover_rel)
                b["coverImage"] = cover_rel
                updated = True
            if b.get("pages") != num_pages or b.get("fileSizeMB") != size_mb or (toc and len(toc) > len(b.get("toc") or [])):
                b["pages"] = num_pages
                b["fileSizeMB"] = size_mb
                if toc:
                    b["toc"] = toc
                updated = True
        else:
            render_cover_webp(pdf_path, cover_rel)
            title = meta_title or stem.replace("_", " ").replace("-", " ").strip()
            low = title.lower()
            cat = "Toán học" if "toan" in low or "toán" in low else ("Lập trình" if "python" in low or "c++" in low else ("Kỹ năng" if "latex" in low or "tikz" in low else "Tin học"))
            new_entry = {
                "id": f"dk-book-{slugify(stem)}",
                "title": title,
                "subtitle": "Ấn phẩm điện tử biên soạn & phát hành bởi DKSchool",
                "author": meta_author,
                "publisher": "DKSchool",
                "copyright": f"Bản quyền © {date.today().year} DKSchool & tác giả {meta_author}",
                "category": cat,
                "code": f"DK-BK-{slugify(stem)[:10].upper()}",
                "edition": f"Ấn bản {date.today().year}",
                "year": date.today().year,
                "sizeLabel": "A4 (21,0 × 29,7 cm)",
                "fileSizeMB": size_mb,
                "pages": num_pages,
                "description": f"Ấn phẩm {title} ({num_pages} trang) — đọc trực tiếp và tải về miễn phí tại Thư viện Sách DKSchool.",
                "tags": [cat, "DKSchool"],
                "coverColor": "from-sky-700 via-blue-800 to-slate-900",
                "coverImage": cover_rel,
                "format": "pdf",
                "pdfUrl": rel_pdf,
                "featured": False,
                "allowDownload": True,
                "isCatalog": True,
                "createdAt": str(date.today()),
                "toc": toc,
                "chapters": []
            }
            catalog["books"].insert(0, new_entry)
            updated = True
            print(f"[+] Published new book: {title} ({num_pages} pages, {len(toc)} TOC entries)")

    if updated:
        catalog["version"] = f"{date.today()}-auto"
        with open(CATALOG_PATH, "w", encoding="utf-8") as f:
            json.dump(catalog, f, ensure_ascii=False, indent=2)
        print(f"[OK] Updated {CATALOG_PATH} ({len(catalog['books'])} books)")
    else:
        print("[OK] Catalog already up to date.")


if __name__ == "__main__":
    main()
