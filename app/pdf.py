"""Pass PDF generation using ReportLab and qrcode.

Specification from guide section 9:
- Page layout: A5 portrait (419.53 x 595.28 pt)
- Header band: brand yellow #FCD406
- Ink text: #141414
- Guest name, group label, event name, date, venue
- Monospace pass code beneath the QR code
- QR payload: exactly W2F-KEYNOTE|<pass_code>
- QR error correction level M, quiet zone of 4 modules, rendered at least 600 px square before placement
- Parking slot when one is allotted; no seat is printed
- Filename: pass-<pass_code>.pdf, Content-Disposition: attachment
"""
from __future__ import annotations

import io
import qrcode
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

BRAND_YELLOW = HexColor("#FCD406")
INK_TEXT = HexColor("#141414")
MUTED_TEXT = HexColor("#555555")

GROUP_LABELS = {
    "inf": "Influencer",
    "int": "International Influencer",
    "mod": "Model",
    "biz": "Business Guest",
    "fam": "Friends & Family",
}


def generate_pass_pdf(
    *,
    pass_code: str,
    guest_name: str,
    group: str,
    event_name: str,
    event_date: str,
    venue: str,
    parking_slot: str | None = None,
) -> bytes:
    buffer = io.BytesIO()
    width, height = A5  # 419.53 x 595.28 points

    c = canvas.Canvas(buffer, pagesize=A5)

    # 1. Yellow header band (#FCD406)
    band_height = 80
    c.setFillColor(BRAND_YELLOW)
    c.rect(0, height - band_height, width, band_height, fill=True, stroke=False)

    # Header text on yellow band
    c.setFillColor(INK_TEXT)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(36, height - 42, event_name.upper())
    c.setFont("Helvetica", 10)
    c.drawString(36, height - 60, "OFFICIAL EVENT ACCESS PASS")

    # 2. Guest Info Section
    c.setFont("Helvetica-Bold", 24)
    c.drawString(36, height - 120, guest_name)

    group_label = GROUP_LABELS.get(group, group.capitalize())
    c.setFont("Helvetica-Bold", 12)
    c.setFillColor(HexColor("#333333"))
    c.drawString(36, height - 140, f"CATEGORY: {group_label.upper()}")

    # 3. QR Code Generation
    # Spec: error correction M, 4 modules quiet zone, >= 600 px square before placing
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=16,  # 16px * ~37-45 modules >= 600px
        border=4,
    )
    qr.add_data(f"W2F-KEYNOTE|{pass_code}")
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="#141414", back_color="white")

    img_buffer = io.BytesIO()
    qr_img.save(img_buffer, format="PNG")
    img_buffer.seek(0)

    # Draw QR code centered
    qr_display_size = 200
    qr_x = (width - qr_display_size) / 2
    qr_y = height - 370
    c.drawImage(ImageReader(img_buffer), qr_x, qr_y, width=qr_display_size, height=qr_display_size)

    # Monospace pass code beneath QR
    c.setFont("Courier-Bold", 16)
    c.setFillColor(INK_TEXT)
    c.drawCentredString(width / 2, qr_y - 24, pass_code)

    # Divider line
    c.setStrokeColor(HexColor("#E0E0E0"))
    c.setLineWidth(1)
    c.line(36, qr_y - 44, width - 36, qr_y - 44)

    # 4. Event Details Section
    details_y = qr_y - 70
    c.setFont("Helvetica-Bold", 10)
    c.setFillColor(MUTED_TEXT)
    c.drawString(36, details_y, "DATE & TIME")
    c.drawString(220, details_y, "VENUE")

    c.setFont("Helvetica-Bold", 12)
    c.setFillColor(INK_TEXT)
    c.drawString(36, details_y - 18, event_date or "14 November 2026")
    c.drawString(220, details_y - 18, venue or "Broadway Cinemas, Coimbatore")

    # 5. Parking Slot (if allotted)
    if parking_slot:
        c.setFont("Helvetica-Bold", 10)
        c.setFillColor(MUTED_TEXT)
        c.drawString(36, details_y - 45, "ALLOTTED PARKING")
        c.setFont("Helvetica-Bold", 12)
        c.setFillColor(INK_TEXT)
        c.drawString(36, details_y - 62, f"Slot {parking_slot}")

    # Notice at footer
    c.setFont("Helvetica-Oblique", 8)
    c.setFillColor(MUTED_TEXT)
    c.drawCentredString(
        width / 2,
        24,
        "Please present this QR code at the desk upon arrival. Non-transferable.",
    )

    c.showPage()
    c.save()
    return buffer.getvalue()
