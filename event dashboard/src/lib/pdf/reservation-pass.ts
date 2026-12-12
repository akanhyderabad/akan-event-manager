import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';

export interface ReservationPassInput {
  bookingId: string;
  pin: string;
  guestName: string;
  eventName: string;
  eventDate: string;
  eventTime?: string | null;
  guestCount: number;
  tableSummary?: string | null;
  amountDueAtVenue: number;
  qrValue: string;
}

const PAGE_W = 420;
const PAGE_H = 595;

// The built-in PDF fonts use WinAnsi, not Unicode. Event titles often contain
// decorative emoji; keep supported text without changing the stored booking or
// its QR payload. An unsupported name must not prevent a guest getting a pass.
function printableText(value: string, font: PDFFont): string {
  const supported = new Set(font.getCharacterSet());
  return Array.from(value.normalize('NFC').replace(/₹/g, 'Rs ').replace(/\s+/g, ' '))
    .filter((character) => supported.has(character.codePointAt(0)!))
    .join('').trim() || 'See booking details';
}

function wrapText(value: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of value.split(' ')) {
    if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > width) {
      lines.push(line);
      line = '';
    }
    // Also split long unbroken table labels/names at the printable boundary.
    for (const character of (line ? ' ' : '') + word) {
      if (font.widthOfTextAtSize(line + character, size) > width) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatINR(amount: number): string {
  return `Rs ${Math.round(amount * 100) / 100}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export async function generateReservationPassPdf(input: ReservationPassInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const rows = [
    ['Guest', input.guestName],
    ['Event', input.eventName],
    ['Date', input.eventDate],
    ['Time', input.eventTime || 'TBA'],
    ['Guests', String(input.guestCount)],
    ['Table', input.tableSummary || 'Not specified'],
    ['Payable at venue', formatINR(input.amountDueAtVenue)],
  ].map(([label, value]) => ({ label, lines: wrapText(printableText(value, bold), bold, 11, PAGE_W - 160 - 36) }));
  // Leave room for wrapped titles and a clear gap above the footer.
  const extraHeight = 20 + rows.reduce((sum, row) => sum + (row.lines.length - 1) * 14, 0);
  const pageHeight = PAGE_H + extraHeight;
  const page = pdf.addPage([PAGE_W, pageHeight]);

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: pageHeight, color: rgb(0.98, 0.96, 0.93) });
  page.drawRectangle({ x: 24, y: 24, width: PAGE_W - 48, height: pageHeight - 48, color: rgb(1, 1, 1), borderColor: rgb(0.9, 0.87, 0.82), borderWidth: 1 });

  page.drawText('Akan Reservation Pass', { x: 36, y: pageHeight - 56, size: 20, font: bold, color: rgb(0.11, 0.07, 0.05) });
  page.drawText(printableText(`Booking ID: ${input.bookingId}`, font), { x: 36, y: pageHeight - 82, size: 11, font, color: rgb(0.45, 0.36, 0.28) });

  const qrBytes = await QRCode.toBuffer(input.qrValue, {
    errorCorrectionLevel: 'M',
    margin: 4,
    width: 280,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
  const qr = await pdf.embedPng(qrBytes);
  page.drawImage(qr, { x: 110, y: 250 + extraHeight, width: 200, height: 200 });

  page.drawText(printableText(`PIN: ${input.pin}`, bold), {
    x: 36,
    y: 224 + extraHeight,
    size: 16,
    font: bold,
    color: rgb(0.76, 0.33, 0.1),
  });
  page.drawText('Show this QR at entry. Keep the PIN handy for support/reference.', {
    x: 36,
    y: 205 + extraHeight,
    size: 10,
    font,
    color: rgb(0.45, 0.36, 0.28),
  });

  let y = 172 + extraHeight;
  for (const { label, lines } of rows) {
    page.drawText(label, { x: 36, y, size: 10, font, color: rgb(0.55, 0.46, 0.38) });
    lines.forEach((line, index) => {
      page.drawText(line, { x: 160, y: y - index * 14, size: 11, font: bold, color: rgb(0.11, 0.07, 0.05) });
    });
    y -= (lines.length - 1) * 14;
    y -= 20;
  }

  page.drawText('Please present this pass at the venue entrance.', {
    x: 36,
    y: 42,
    size: 10,
    font,
    color: rgb(0.45, 0.36, 0.28),
  });

  return pdf.save();
}
