import jsPDF from 'jspdf';
import 'jspdf-autotable';

// ──────────────────────────────────────────────
// OLL Company Details (Seller)
// ──────────────────────────────────────────────
const COMPANY = {
  name: 'Clonefutura Live Solutions Pvt Ltd.',
  address: '103 1st floor - Kshitij building, Veera Desai Rd, Dattaguru Nagar, Azad Nagar, Andheri West, Mumbai, Maharashtra 400053',
  phone: '9323835523',
  email: 'accounts@clonefutura.com',
  gstin: '27AAKCC1113B1ZC',
  website: 'https://www.oll.co/',
  stateCode: '27',
  stateName: 'Maharashtra',
  cin: 'U80903MH2022PTC377002',
  pan: 'AAKCC1113B',
  bank: 'HDFC Bank',
  accountNo: '50200063789133',
  ifsc: 'HDFC0000240',
  branch: 'Sandoz House Worli',
  regdOffice: '91, Nagdevi Cross Lane Mumbai-400003',
};

const HSN_SAC = '999259';

// ──────────────────────────────────────────────
// Number to Words (Indian Rupees)
// ──────────────────────────────────────────────
function numberToWords(num) {
  if (num === 0) return 'Zero';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertGroup(n) {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
    return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convertGroup(n % 100) : '');
  }

  const intPart = Math.floor(Math.abs(num));
  if (intPart === 0) return 'Zero';

  let result = '';
  const crore = Math.floor(intPart / 10000000);
  const lakh = Math.floor((intPart % 10000000) / 100000);
  const thousand = Math.floor((intPart % 100000) / 1000);
  const remainder = intPart % 1000;

  if (crore > 0) result += convertGroup(crore) + ' Crore ';
  if (lakh > 0) result += convertGroup(lakh) + ' Lakh ';
  if (thousand > 0) result += convertGroup(thousand) + ' Thousand ';
  if (remainder > 0) result += convertGroup(remainder);

  return result.trim();
}

function amountInWords(amount) {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  let words = 'Indian Rupee ' + numberToWords(rupees);
  if (paise > 0) {
    words += ' and ' + numberToWords(paise) + ' Paise';
  }
  words += ' Only';
  return words;
}

function formatINR(num) {
  if (!num && num !== 0) return '0.00';
  const n = Number(num);
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function loadImageAsDataURL(url, maxWidth = 200, maxHeight = 200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxWidth || h > maxHeight) {
        const ratio = Math.min(maxWidth / w, maxHeight / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      // Fill white background to avoid black on transparency
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = url;
  });
}

export const MAX_INVOICE_NO_LEN = 16;

export function fitInvoiceNumber16(rawNo) {
  const raw = String(rawNo || '').trim().replace(/\s+/g, '');
  if (raw.length <= MAX_INVOICE_NO_LEN) return raw;
  const mOll = raw.match(/^OLL(\d{4})\/([A-Za-z]+-?)(\d+)$/i);
  if (mOll) {
    const [, yr4, tag, digits] = mOll;
    const compact = `OLL${yr4.slice(-2)}/${tag}${digits}`;
    if (compact.length <= MAX_INVOICE_NO_LEN) return compact;
    const compact2 = `OLL${yr4.slice(-2)}/C-${digits}`;
    if (compact2.length <= MAX_INVOICE_NO_LEN) return compact2;
  }
  const mNum = raw.match(/^(.*?)(\d+)$/);
  if (mNum) {
    const [, prefix, digits] = mNum;
    if (digits.length >= MAX_INVOICE_NO_LEN) return digits.slice(-MAX_INVOICE_NO_LEN);
    return `${prefix.slice(0, MAX_INVOICE_NO_LEN - digits.length)}${digits}`;
  }
  return raw.slice(0, MAX_INVOICE_NO_LEN);
}

function generateInvoiceNumber(payment) {
  if (payment?.invoice_no) return fitInvoiceNumber16(payment.invoice_no);
  if (payment?.generated_invoice_no) return fitInvoiceNumber16(payment.generated_invoice_no);
  const now = new Date();
  const year = now.getFullYear();
  const idx = (payment?.tranche_index || 0) + 1;
  const schoolPart = (payment?.school_id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || 'SCH';
  return fitInvoiceNumber16(`OLL${year}/${schoolPart}-${idx}`);
}

// ──────────────────────────────────────────────
// GST Calculation
// ──────────────────────────────────────────────
function calculateGST(amount, gstType, schoolState) {
  // Book GST = no GST applicable
  if (gstType === 'book_gst_0' || gstType === 'book_gst') {
    return {
      baseAmount: amount,
      totalWithGST: amount,
      cgstRate: 0, cgstAmount: 0,
      sgstRate: 0, sgstAmount: 0,
      igstRate: 0, igstAmount: 0,
      isIntraState: true,
      isBookGST: true,
    };
  }

  const gstRate = 18;
  const halfRate = gstRate / 2;
  let baseAmount, gstAmount;

  // payment.amount always represents the INCLUSIVE total (what the school actually pays).
  // For both inclusive_18 and exclusive_18: extract the base by dividing by (1 + GST rate).
  // The difference is only in DISPLAY:
  //   inclusive_18 → GST shown per line item inside the table
  //   exclusive_18 → GST shown as separate line items below the subtotal
  if (gstType === 'inclusive_18' || gstType === 'inclusive' ||
      gstType === 'exclusive_18' || gstType === 'exclusive') {
    baseAmount = amount / (1 + gstRate / 100);
    gstAmount = amount - baseAmount;
  } else {
    // Unknown / legacy: add GST on top of base
    baseAmount = amount;
    gstAmount = amount * gstRate / 100;
  }

  const isIntraState = schoolState ? schoolState.toLowerCase().includes('maharashtra') : true;

  if (isIntraState) {
    return {
      baseAmount, totalWithGST: baseAmount + gstAmount,
      cgstRate: halfRate, cgstAmount: gstAmount / 2,
      sgstRate: halfRate, sgstAmount: gstAmount / 2,
      igstRate: 0, igstAmount: 0,
      isIntraState: true, isBookGST: false,
    };
  } else {
    return {
      baseAmount, totalWithGST: baseAmount + gstAmount,
      cgstRate: 0, cgstAmount: 0,
      sgstRate: 0, sgstAmount: 0,
      igstRate: gstRate, igstAmount: gstAmount,
      isIntraState: false, isBookGST: false,
    };
  }
}

// ──────────────────────────────────────────────
// Main: Generate Invoice PDF
// ──────────────────────────────────────────────
export async function generateInvoicePDF(payment, schoolData, {
  skipDownload = false,
  invoiceNo: optionsInvoiceNo = '',
  preserveInvoiceNo = false,
  nameOverride = '',
  customLineItems = null,
  billTo = null,         // { name, address, gstin, state } — full override of Bill To
  shipTo = null,         // { name, address, state } — full override of Ship To
  placeOfSupply = null,  // explicit place-of-supply state name (drives IGST/CGST+SGST)
} = {}) {
  const doc = new jsPDF('p', 'mm', 'a4');
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const innerLeft = margin;
  const innerRight = pageWidth - margin;
  let y = margin;

  // ── Determine if distributor payment ─────────────────────────────────────
  const onboardingData = schoolData?.onboarding_data || {};
  const isDistributor = onboardingData.payment_mode === 'from_distributor';

  // Load images
  let logoImg = null;
  let signImg = null;
  try { logoImg = await loadImageAsDataURL('/oll_logo_invoice.png', 120, 200); } catch (e) { console.warn('[invoicePdfGenerator] Could not load OLL logo image — invoice will render without logo:', e?.message || e); }
  try { signImg = await loadImageAsDataURL('/shreyaan_sign.png', 200, 100); } catch (e) { console.warn('[invoicePdfGenerator] Could not load signature image — invoice will render without signature:', e?.message || e); }

  // ─── Border ───
  const drawBorder = () => {
    doc.setDrawColor(30, 58, 95);
    doc.setLineWidth(0.5);
    doc.rect(margin - 2, margin - 2, contentWidth + 4, pageHeight - margin * 2 + 4);
  };
  const innerBottom = pageHeight - margin - 2; // 2mm padding inside the border
  const ensureSpace = (needed) => {
    if (y + needed > innerBottom) {
      doc.addPage();
      drawBorder();
      y = margin;
    }
  };
  drawBorder();

  // ─── Header: OLL Logo + OLL Company Info (ALWAYS OLL, never distributor) ─
  const logoH = 30;
  const logoW = 16.9;
  if (logoImg) {
    doc.addImage(logoImg, 'JPEG', innerLeft + 2, y, logoW, logoH);
  }

  const companyX = innerLeft + logoW + 6;
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 95);
  doc.text(COMPANY.name, companyX, y + 8);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(80, 80, 80);
  // Wrap the long address across up to 2 lines so it never overflows the page width.
  const addrMaxW = innerRight - companyX - 55; // leave room for the invoice title on the right
  const addrLines = doc.splitTextToSize(COMPANY.address, addrMaxW).slice(0, 2);
  doc.text(addrLines, companyX, y + 14);
  const addrBottomY = y + 14 + (addrLines.length - 1) * 3.2;
  doc.text(`Phone: ${COMPANY.phone}  |  Email: ${COMPANY.email}`, companyX, addrBottomY + 5);
  doc.text(`GSTIN: ${COMPANY.gstin}  |  ${COMPANY.website}`, companyX, addrBottomY + 10);

  // TAX INVOICE title (no "TAX" prefix for book_gst)
  const headerGstType = schoolData?.onboarding_data?.gst_type || payment.gst_type || 'exclusive_18';
  const invoiceTitle = (headerGstType === 'book_gst_0' || headerGstType === 'book_gst') ? 'INVOICE' : 'TAX INVOICE';
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 95);
  doc.text(invoiceTitle, innerRight - 2, y + 12, { align: 'right' });

  y += 34;

  // ─── Divider ───
  doc.setDrawColor(30, 58, 95);
  doc.setLineWidth(0.3);
  doc.line(innerLeft, y, innerRight, y);
  y += 4;

  // ─── Invoice Details ───
  const rawInvNo = String(optionsInvoiceNo || payment?.invoice_no || payment?.generated_invoice_no || generateInvoiceNumber(payment)).trim();
  const invoiceNo = preserveInvoiceNo ? rawInvNo : fitInvoiceNumber16(rawInvNo);
  // Prefer the actual invoice date from the record (custom invoices store it
  // as `invoice_date`; legacy records may use `date` / `payment_date` / `created_at`).
  // Falling back to `new Date()` caused every download to show today's date.
  const invoiceDateRaw = payment.invoice_date
    || payment.date
    || payment.payment_date
    || payment.created_at
    || new Date().toISOString();
  const invoiceDate = new Date(invoiceDateRaw).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const dueDate = payment.due_date
    ? new Date(payment.due_date).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : invoiceDate;

  const INDIAN_STATES_LIST = [
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
    'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
    'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
    'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
    'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
    'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Chandigarh', 'Puducherry',
    'Andaman and Nicobar', 'Lakshadweep', 'Dadra and Nagar Haveli',
  ];

  const STATE_GST_CODES = {
    'Andhra Pradesh': '37', 'Arunachal Pradesh': '12', 'Assam': '18', 'Bihar': '10',
    'Chhattisgarh': '22', 'Goa': '30', 'Gujarat': '24', 'Haryana': '06',
    'Himachal Pradesh': '02', 'Jharkhand': '20', 'Karnataka': '29', 'Kerala': '32',
    'Madhya Pradesh': '23', 'Maharashtra': '27', 'Manipur': '14', 'Meghalaya': '17',
    'Mizoram': '15', 'Nagaland': '13', 'Odisha': '21', 'Punjab': '03',
    'Rajasthan': '08', 'Sikkim': '11', 'Tamil Nadu': '33', 'Telangana': '36',
    'Tripura': '16', 'Uttar Pradesh': '09', 'Uttarakhand': '05', 'West Bengal': '19',
    'Delhi': '07', 'Jammu and Kashmir': '01', 'Ladakh': '38', 'Chandigarh': '04',
    'Puducherry': '34', 'Andaman and Nicobar': '35', 'Lakshadweep': '31',
    'Dadra and Nagar Haveli': '26',
  };

  // Detect state from address text when not explicitly stored
  const detectStateFromAddress = (addr) => {
    if (!addr) return '';
    const lower = addr.toLowerCase();
    // Check longer names first to avoid partial matches
    const sorted = [...INDIAN_STATES_LIST].sort((a, b) => b.length - a.length);
    for (const s of sorted) {
      if (lower.includes(s.toLowerCase())) return s;
    }
    return '';
  };

  const rawStateField = schoolData?.state || schoolData?.onboarding_data?.state || '';
  const fullAddressForDetection = [
    schoolData?.address, schoolData?.onboarding_data?.address,
    schoolData?.location, schoolData?.city,
  ].filter(Boolean).join(', ');
  // Place-of-supply override (from custom invoice or per-school setting) wins over
  // any detected state. This drives IGST vs CGST+SGST math AND the "Place of Supply"
  // header line on the PDF.
  const schoolState = placeOfSupply
    || rawStateField
    || detectStateFromAddress(fullAddressForDetection);
  const isMaharashtra = schoolState.toLowerCase().includes('maharashtra');
  const gstStateCode = STATE_GST_CODES[schoolState] || '';
  const placeOfSupplyLabel = schoolState
    ? (gstStateCode ? `${schoolState} (${gstStateCode})` : schoolState)
    : 'Maharashtra (27)';

  doc.setFontSize(8);
  const detailsLeft = innerLeft + 2;
  const detailsRight = pageWidth / 2 + 10;

  const addDetailPair = (label, value, x, rowY) => {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 100, 100);
    doc.text(label, x, rowY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 30, 30);
    doc.text(String(value || 'N/A'), x + 32, rowY);
  };

  addDetailPair('Invoice No:', invoiceNo, detailsLeft, y);
  addDetailPair('Terms:', 'Due on Receipt', detailsRight, y);
  y += 5;
  addDetailPair('Invoice Date:', invoiceDate, detailsLeft, y);
  addDetailPair('Due Date:', dueDate, detailsRight, y);
  y += 5;
  addDetailPair('Place of Supply:', placeOfSupplyLabel, detailsLeft, y);
  y += 6;

  // ─── Divider ───
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.2);
  doc.line(innerLeft, y, innerRight, y);
  y += 4;

  // ─── Bill To / Ship To ───
  // Layout supports three modes:
  //   1. Per-payment defaults: Bill To = school, Ship To = school.
  //      For distributor mode: Bill To = distributor, Ship To = school.
  //   2. `nameOverride` (legacy per-school override): replaces only the Bill To NAME.
  //   3. `billTo` / `shipTo` (full overrides from custom invoices or per-school
  //      detailed settings): completely replace the respective block.
  const schoolName = schoolData?.school_name || payment.school_name || 'N/A';
  const rawAddr = schoolData?.address || schoolData?.onboarding_data?.address || '';
  const cityVal = schoolData?.city || schoolData?.onboarding_data?.city || '';
  const pincode = schoolData?.pincode || schoolData?.onboarding_data?.pincode || '';
  const statePinPart = schoolState && pincode ? `${schoolState} - ${pincode}` : pincode || schoolState;
  const addrParts = [rawAddr, cityVal, statePinPart].filter(Boolean);
  const schoolAddress = addrParts.join(', ');
  const schoolGSTIN = schoolData?.gstin || schoolData?.onboarding_data?.gstin || '';
  const halfWidth = contentWidth / 2 - 2;

  // Resolve final Bill To block (full override > legacy nameOverride > distributor > school)
  const billToBlock = billTo && (billTo.name || billTo.address)
    ? {
        name: billTo.name || schoolName,
        address: billTo.address || '',
        gstin: billTo.gstin || '',
      }
    : (isDistributor
      ? {
          name: onboardingData.distributor_name || 'Distributor',
          address: onboardingData.distributor_address || '',
          gstin: onboardingData.distributor_gstin || '',
        }
      : {
          name: (nameOverride && nameOverride.trim()) || schoolName,
          address: schoolAddress,
          gstin: schoolGSTIN,
        });

  // Resolve final Ship To block (full override > school default)
  const shipToBlock = shipTo && (shipTo.name || shipTo.address)
    ? {
        name: shipTo.name || schoolName,
        address: shipTo.address || '',
      }
    : {
        name: schoolName,
        address: schoolAddress,
      };

  // Render a Bill To / Ship To panel with dynamic height that hugs its content
  // (no more fixed 22pt rect → no more overlap when addresses wrap).
  const renderPartyBlock = (label, block, xPos) => {
    const innerWidth = halfWidth - 6;
    doc.setFontSize(8);
    const nameLines = block.name ? doc.splitTextToSize(String(block.name), innerWidth) : [];
    doc.setFontSize(7);
    const addrLines = block.address ? doc.splitTextToSize(String(block.address), innerWidth) : [];
    const gstLines = block.gstin ? doc.splitTextToSize(`GSTIN: ${block.gstin}`, innerWidth) : [];

    // Vertical math (in points). label=4 top pad, then name(s) at 4mm height each,
    // address(es) at 3.5mm each, gstin at 3.5mm, then 3mm bottom pad.
    const blockHeight = 4 + 4 + (nameLines.length - 1) * 3.5
      + (addrLines.length ? 2 + addrLines.length * 3.5 : 0)
      + (gstLines.length ? 1 + gstLines.length * 3.5 : 0)
      + 3;

    doc.setFillColor(248, 250, 252);
    doc.roundedRect(xPos, y, halfWidth, blockHeight, 2, 2, 'F');

    let cy = y + 5;
    // Label
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 100, 100);
    doc.text(label, xPos + 3, cy);
    cy += 4;

    // Name (bold, can wrap to 2 lines if extremely long)
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 30, 30);
    nameLines.forEach((ln, i) => {
      doc.text(ln, xPos + 3, cy + i * 3.5);
    });
    cy += Math.max(nameLines.length, 1) * 3.5;

    // Address
    if (addrLines.length) {
      cy += 1.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(80, 80, 80);
      addrLines.forEach((ln, i) => {
        doc.text(ln, xPos + 3, cy + i * 3.5);
      });
      cy += addrLines.length * 3.5;
    }

    // GSTIN
    if (gstLines.length) {
      cy += 1;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(80, 80, 80);
      gstLines.forEach((ln, i) => {
        doc.text(ln, xPos + 3, cy + i * 3.5);
      });
    }

    return blockHeight;
  };

  const billHeight = renderPartyBlock('Bill To', billToBlock, innerLeft);
  const shipHeight = renderPartyBlock('Ship To', shipToBlock, innerLeft + halfWidth + 4);
  // Advance y past the taller of the two blocks + 6pt breathing room
  y += Math.max(billHeight, shipHeight) + 6;

  // ─── Items Table ───
  // gst_type is stored in onboarding_data; fall back to payment field for legacy records
  const gstType = schoolData?.onboarding_data?.gst_type || payment.gst_type || 'exclusive_18';
  const gst = calculateGST(payment.amount || 0, gstType, schoolState);

  // Build per-grade rows from grade_pricing[]
  // `customLineItems` (when supplied) replaces grade_pricing for fully custom invoices.
  // Each item: { desc, qty, rate }. Rows are NOT scaled — they're used as-provided.
  const rawGrades = customLineItems && customLineItems.length > 0
    ? customLineItems
        .filter(li => li.desc && (li.qty || li.amount))
        .map(li => ({
          grade: li.desc,           // grade field overloaded to carry custom description
          students: li.qty || 1,
          price_per_student: li.rate ?? (Number(li.amount || 0) / Math.max(1, Number(li.qty || 1))),
          _custom: true,            // marker so we know to skip the "Grade " prefix later
        }))
    : (schoolData?.onboarding_data?.grade_pricing || [])
        .filter(g => g.grade && g.students && g.price_per_student);

  // Sum of (students × rate) across all grades — the full contract base
  const rawContractTotal = rawGrades.reduce(
    (sum, g) => sum + (parseInt(g.students) || 0) * (parseFloat(g.price_per_student) || 0),
    0
  );

  // Scaling factor: distributes tranche amounts proportionally across grades
  const scalingFactor = rawContractTotal > 0 ? gst.baseAmount / rawContractTotal : 1;

  // Helper: build one row per grade with per-row GST split
  function buildGradeRows() {
    return rawGrades.map((g, idx) => {
      const students = parseInt(g.students) || 0;
      const rateRaw = parseFloat(g.price_per_student) || 0;
      // Proportionally scaled base amount for this grade in the invoice
      const rowBase = students * rateRaw * scalingFactor;
      // Scale the rate so that Qty × scaledRate = rowBase (consistent math on invoice)
      const scaledRate = students > 0 ? rowBase / students : rateRaw * scalingFactor;
      const rowCGST = rowBase * gst.cgstRate / 100;
      const rowSGST = rowBase * gst.sgstRate / 100;
      const rowIGST = rowBase * gst.igstRate / 100;
      // Use plain description when this is a custom line item (e.g. "Robotics Lab Setup")
      const desc = g._custom ? String(g.grade) : `Grade ${g.grade}`;
      return { idx, desc, students, scaledRate, rowBase, rowCGST, rowSGST, rowIGST };
    });
  }

  // Fallback single-row data (when no detailed grade_pricing)
  function buildFallbackRow(desc) {
    const totalStudents = schoolData?.onboarding_data?.total_students || payment.qty || '';
    const pricePerStudent = totalStudents ? (gst.baseAmount / Number(totalStudents)) : gst.baseAmount;
    return {
      desc: desc + (payment.tranche_info ? ` (${payment.tranche_info})` : ''),
      qtyStr: totalStudents ? String(totalStudents) : '1',
      rateStr: formatINR(totalStudents ? pricePerStudent : gst.baseAmount),
    };
  }

  const useGradeRows = rawGrades.length > 0;
  const gradeRows = useGradeRows ? buildGradeRows() : [];
  const fallback = !useGradeRows ? buildFallbackRow(schoolName) : null;

  // Table layout depends on GST type
  // For exclusive GST (exclusive_18 / exclusive): GST is shown only in the summary totals section,
  // NOT per line item — to avoid the appearance of double-charging.
  // For inclusive GST: per-item GST breakdown is shown since the tax is embedded in the rate.
  const isExclusiveGST = gstType === 'exclusive_18' || gstType === 'exclusive';

  let tableHeaders, tableBody, columnStyles;

  // Simple table layout (no per-row GST columns): used for book_gst and exclusive GST types
  const simpleColumnStyles = {
    0: { halign: 'center', cellWidth: 10 },
    1: { cellWidth: 'auto' },
    2: { halign: 'center', cellWidth: 20 },
    3: { halign: 'center', cellWidth: 18 },
    4: { halign: 'right', cellWidth: 28 },
    5: { halign: 'right', cellWidth: 28 },
  };

  if (gst.isBookGST || isExclusiveGST) {
    // Book GST = 0% tax. Exclusive = GST shown ONLY as CGST/SGST lines beneath
    // subtotal — table stays simple (base amounts only, no per-row GST cols).
    tableHeaders = [['#', 'Item & Description', 'HSN/SAC', 'Qty', 'Rate', 'Amount']];
    columnStyles = simpleColumnStyles;
    tableBody = useGradeRows
      ? gradeRows.map(r => [String(r.idx + 1), r.desc, HSN_SAC, String(r.students), formatINR(r.scaledRate), formatINR(r.rowBase)])
      : [['1', fallback.desc, HSN_SAC, fallback.qtyStr, fallback.rateStr, formatINR(gst.baseAmount)]];

  } else if (gst.isIntraState) {
    // Inclusive intra-state: show CGST/SGST breakdown per line item AND the
    // row "Amount" is the INCLUSIVE total (base + CGST + SGST) so there's no
    // need to re-add GST beneath subtotal.
    tableHeaders = [['#', 'Item & Description', 'HSN/SAC', 'Qty', 'Rate', 'CGST %', 'CGST Amt', 'SGST %', 'SGST Amt', 'Amount']];
    columnStyles = {
      0: { halign: 'center', cellWidth: 8 },
      1: { cellWidth: 'auto' },
      2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'center', cellWidth: 13 },
      4: { halign: 'right', cellWidth: 18 },
      5: { halign: 'center', cellWidth: 12 },
      6: { halign: 'right', cellWidth: 18 },
      7: { halign: 'center', cellWidth: 12 },
      8: { halign: 'right', cellWidth: 18 },
      9: { halign: 'right', cellWidth: 20 },
    };
    tableBody = useGradeRows
      ? gradeRows.map(r => [
          String(r.idx + 1), r.desc, HSN_SAC, String(r.students), formatINR(r.scaledRate),
          `${gst.cgstRate}%`, formatINR(r.rowCGST),
          `${gst.sgstRate}%`, formatINR(r.rowSGST),
          formatINR(r.rowBase + r.rowCGST + r.rowSGST),
        ])
      : [['1', fallback.desc, HSN_SAC, fallback.qtyStr, fallback.rateStr,
          `${gst.cgstRate}%`, formatINR(gst.cgstAmount),
          `${gst.sgstRate}%`, formatINR(gst.sgstAmount),
          formatINR(gst.baseAmount + gst.cgstAmount + gst.sgstAmount)]];

  } else {
    // Inter-state inclusive: IGST per line item, Amount column inclusive.
    tableHeaders = [['#', 'Item & Description', 'HSN/SAC', 'Qty', 'Rate', 'IGST %', 'IGST Amt', 'Amount']];
    columnStyles = {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 'auto' },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'center', cellWidth: 16 },
      4: { halign: 'right', cellWidth: 22 },
      5: { halign: 'center', cellWidth: 14 },
      6: { halign: 'right', cellWidth: 22 },
      7: { halign: 'right', cellWidth: 24 },
    };
    tableBody = useGradeRows
      ? gradeRows.map(r => [
          String(r.idx + 1), r.desc, HSN_SAC, String(r.students), formatINR(r.scaledRate),
          `${gst.igstRate}%`, formatINR(r.rowIGST),
          formatINR(r.rowBase + r.rowIGST),
        ])
      : [['1', fallback.desc, HSN_SAC, fallback.qtyStr, fallback.rateStr,
          `${gst.igstRate}%`, formatINR(gst.igstAmount),
          formatINR(gst.baseAmount + gst.igstAmount)]];
  }

  doc.autoTable({
    head: tableHeaders,
    body: tableBody,
    startY: y,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 58, 95],
      textColor: [255, 255, 255],
      fontSize: 6.5,
      fontStyle: 'bold',
      halign: 'center',
      cellPadding: 2,
    },
    bodyStyles: {
      fontSize: 7,
      cellPadding: 2.5,
      textColor: [30, 30, 30],
    },
    columnStyles,
  });

  y = doc.lastAutoTable.finalY + 4;

  // ─── Totals Section ───
  const totalsX = innerRight - 70;
  const totalsW = 68;

  const addTotalRow = (label, value, isBold, bgColor) => {
    if (bgColor) {
      doc.setFillColor(...bgColor);
      doc.rect(totalsX, y - 3, totalsW, 6, 'F');
    }
    doc.setFontSize(8);
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.setTextColor(isBold ? 30 : 80, isBold ? 30 : 80, isBold ? 30 : 80);
    doc.text(label, totalsX + 2, y);
    doc.text(value, totalsX + totalsW - 2, y, { align: 'right' });
    y += 6;
  };

  // For INCLUSIVE GST the per-row Amount column already includes CGST+SGST,
  // so Subtotal matches the gross total and we skip the CGST/SGST breakdown
  // rows beneath to avoid double-charging the viewer's eye.
  // For EXCLUSIVE GST the table shows base-only amounts, Subtotal is the
  // base sum and CGST+SGST (or IGST) are added as separate rows beneath.
  const subtotalForDisplay = isExclusiveGST ? gst.baseAmount : gst.totalWithGST;
  addTotalRow('Sub Total', formatINR(subtotalForDisplay), false);

  if (!gst.isBookGST && isExclusiveGST) {
    if (gst.isIntraState) {
      addTotalRow(`CGST (${gst.cgstRate}%)`, formatINR(gst.cgstAmount), false);
      addTotalRow(`SGST (${gst.sgstRate}%)`, formatINR(gst.sgstAmount), false);
    } else {
      addTotalRow(`IGST (${gst.igstRate}%)`, formatINR(gst.igstAmount), false);
    }
  }

  y += 1;
  addTotalRow('Total', `Rs. ${formatINR(gst.totalWithGST)}`, true, [30, 58, 95]);
  // Override text color for total row (white on dark bg)
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.text('Total', totalsX + 2, y - 6);
  doc.text(`Rs. ${formatINR(gst.totalWithGST)}`, totalsX + totalsW - 2, y - 6, { align: 'right' });

  y += 2;
  // ── Tranches → Payment Schedule & Balance Due override ────────────────
  const tranches = Array.isArray(payment.tranches) ? payment.tranches : [];
  const trancheSum = tranches.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const paidFromTranches = tranches.reduce((s, t) => s + (String(t.status).toLowerCase() === 'paid' ? (Number(t.amount) || 0) : 0), 0);
  const hasTranches = tranches.length > 0 && trancheSum > 0;

  // Balance Due logic:
  //  • With tranches → Balance Due = Total − (sum of ALL tranche amounts)
  //    (i.e. the "Remaining" that hasn't been scheduled into a tranche yet).
  //  • Without tranches → legacy behaviour (Total − paid_amount).
  const paidAmount = hasTranches
    ? paidFromTranches
    : (payment.status === 'paid'
        ? gst.totalWithGST
        : Number(payment.paid_amount || 0));
  const balanceDue = hasTranches
    ? Math.max(0, gst.totalWithGST - trancheSum)
    : Math.max(0, gst.totalWithGST - paidAmount);

  if (paidAmount > 0 && payment.status !== 'paid') {
    addTotalRow('Amount Paid', `Rs. ${formatINR(paidAmount)}`, false);
  }
  if (payment.status === 'paid' && !hasTranches) {
    addTotalRow('Amount Paid', `Rs. ${formatINR(gst.totalWithGST)}`, false);
  }
  addTotalRow('Balance Due', `Rs. ${formatINR(balanceDue)}`, true);
  y += 4;

  // ─── Amount in Words ───
  doc.setDrawColor(200, 200, 200);
  doc.line(innerLeft, y, innerRight, y);
  y += 5;
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 95);
  doc.text('Total In Words', innerLeft + 2, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 30, 30);
  doc.text(amountInWords(gst.totalWithGST), innerLeft + 2, y);
  y += 7;

  // ─── Payment Schedule (tranches) ─────────────────────────────────────
  if (hasTranches) {
    doc.setDrawColor(200, 200, 200);
    doc.line(innerLeft, y, innerRight, y);
    y += 5;
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 58, 95);
    doc.text('Payment Schedule', innerLeft + 2, y);
    y += 3;

    // Header row
    const scheduleCols = [
      { label: '#', w: 10, align: 'left' },
      { label: 'Tranche',       w: 62, align: 'left' },
      { label: 'Due Date',      w: 30, align: 'left' },
      { label: 'Amount',        w: 32, align: 'right' },
      { label: 'Status',        w: (innerRight - innerLeft) - 10 - 62 - 30 - 32 - 4, align: 'left' },
    ];
    // Header background
    doc.setFillColor(241, 245, 249);
    doc.rect(innerLeft + 2, y, innerRight - innerLeft - 4, 6, 'F');
    doc.setFontSize(6.8);
    doc.setTextColor(30, 58, 95);
    doc.setFont('helvetica', 'bold');
    let cx = innerLeft + 2 + 2;
    scheduleCols.forEach((c) => {
      const tx = c.align === 'right' ? cx + c.w - 2 : cx + 1;
      doc.text(c.label.toUpperCase(), tx, y + 4, c.align === 'right' ? { align: 'right' } : undefined);
      cx += c.w;
    });
    y += 6;

    // Body rows
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    tranches.forEach((t, i) => {
      const rowY = y;
      // Alternate light background
      if (i % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(innerLeft + 2, rowY, innerRight - innerLeft - 4, 6, 'F');
      }
      let rcx = innerLeft + 2 + 2;
      const rowVals = [
        String(i + 1),
        (t.name || `Tranche ${i + 1}`),
        t.due_date ? new Date(t.due_date).toLocaleDateString('en-IN') : '—',
        `Rs. ${formatINR(Number(t.amount) || 0)}`,
        (t.status || 'pending').toUpperCase(),
      ];
      scheduleCols.forEach((c, j) => {
        // Status colour
        if (j === 4) {
          const s = String(rowVals[4]).toLowerCase();
          if (s === 'paid') doc.setTextColor(22, 163, 74);
          else if (s === 'overdue') doc.setTextColor(220, 38, 38);
          else doc.setTextColor(180, 130, 0);
          doc.setFont('helvetica', 'bold');
        } else {
          doc.setTextColor(45, 55, 72);
          doc.setFont('helvetica', j === 3 ? 'bold' : 'normal');
        }
        const tx = c.align === 'right' ? rcx + c.w - 2 : rcx + 1;
        doc.text(String(rowVals[j]), tx, rowY + 4, c.align === 'right' ? { align: 'right' } : undefined);
        rcx += c.w;
      });
      y += 6;
    });

    // Schedule summary line
    doc.setFontSize(7);
    doc.setTextColor(45, 55, 72);
    doc.setFont('helvetica', 'normal');
    const scheduledCovered = trancheSum;
    const scheduledPaid = paidFromTranches;
    const scheduledRemaining = Math.max(0, gst.totalWithGST - scheduledCovered);
    y += 2;
    doc.text(`Scheduled via tranches: Rs. ${formatINR(scheduledCovered)}  ·  Paid so far: Rs. ${formatINR(scheduledPaid)}  ·  Unscheduled remaining: Rs. ${formatINR(scheduledRemaining)}`, innerLeft + 2, y);
    y += 5;
  }

  // ─── Notes (inline, single line to save vertical space) ───
  doc.setDrawColor(200, 200, 200);
  doc.line(innerLeft, y, innerRight, y);
  y += 4;
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 95);
  doc.text('Notes:', innerLeft + 2, y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(80, 80, 80);
  doc.text('We appreciate your business and look forward to helping you again soon.', innerLeft + 14, y);
  y += 4;

  // ─── Terms & Conditions (2-column layout for compactness) ───
  doc.setDrawColor(200, 200, 200);
  doc.line(innerLeft, y, innerRight, y);
  y += 4;
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 58, 95);
  doc.text('Terms & Conditions', innerLeft + 2, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(80, 80, 80);
  doc.setFontSize(6.5);
  const terms = [
    `All Payment has to be made in the name of '${COMPANY.name}'`,
    `Company CINO : ${COMPANY.cin}`,
    `Company PAN No. ${COMPANY.pan}`,
    `Bank: ${COMPANY.bank}, Branch: ${COMPANY.branch}`,
    `A/C No. ${COMPANY.accountNo}, IFSC Code: ${COMPANY.ifsc}`,
    `Regd office: ${COMPANY.regdOffice}`,
  ];
  // Render in 2 columns: rows 0-2 in col1, rows 3-5 in col2
  const col1X = innerLeft + 2;
  const col2X = innerLeft + (contentWidth / 2) + 2;
  const termsStartY = y;
  const colRows = Math.ceil(terms.length / 2);
  for (let i = 0; i < terms.length; i++) {
    const col = i < colRows ? 0 : 1;
    const rowInCol = col === 0 ? i : i - colRows;
    const x = col === 0 ? col1X : col2X;
    doc.text(terms[i], x, termsStartY + rowInCol * 3.2);
  }
  y = termsStartY + colRows * 3.2 + 2;

  // ─── Signature ───
  // Anchor the signature block near the bottom of the current page so it always
  // sits on page 1 for typical invoices. Only page-breaks if Terms actually
  // overflowed into the signature strip.
  const signBlockH = 20;
  let signTopY = innerBottom - signBlockH;
  if (y > signTopY - 1) {
    doc.addPage();
    drawBorder();
    signTopY = innerBottom - signBlockH;
  }
  // Divider line just above the anchored signature strip.
  doc.setDrawColor(200, 200, 200);
  doc.line(innerLeft, signTopY, innerRight, signTopY);
  const sy = signTopY + 1;

  const signX = innerRight - 52;
  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 100);
  doc.text(`For ${COMPANY.name}`, signX, sy + 3);

  if (signImg) {
    doc.addImage(signImg, 'JPEG', signX + 5, sy + 4, 24, 10);
  }

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 30, 30);
  doc.text('Shreyaan Daga', signX + 10, sy + 15);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 100);
  doc.text('Authorized Signatory', signX + 6, sy + 18);

  // ─── Save & return ───
  const fileName = `Invoice_${schoolName.replace(/\s+/g, '_')}_${invoiceNo.replace('/', '_')}.pdf`;
  if (!skipDownload) doc.save(fileName);
  // Return invoice number + base64 so the caller can persist it
  return { invoiceNo, fileName, base64: doc.output('datauristring').split(',')[1] };
}
