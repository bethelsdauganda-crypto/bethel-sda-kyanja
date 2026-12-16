const STORAGE_KEY = 'bethel_kyanja_member_info_v1';

document.addEventListener('DOMContentLoaded', () => {
  // 1. Envelope Total Calculator
  const amtInputs = document.querySelectorAll('.amt-input');
  const totalDisplay = document.getElementById('envelopeTotal');

  if (amtInputs.length && totalDisplay) {
    const updateEnvelopeTotal = () => {
      let sum = 0;
      amtInputs.forEach(input => {
        sum += Number(input.value) || 0;
      });
      totalDisplay.dataset.raw = sum;
      totalDisplay.textContent = 'UGX ' + sum.toLocaleString();
    };
    amtInputs.forEach(input => input.addEventListener('input', updateEnvelopeTotal));
  }

  // 2. Sabbath Attendance Total Calculator
  const attInputs = document.querySelectorAll('.att-input');
  if (attInputs.length) {
    attInputs.forEach(input => input.addEventListener('input', updateAttendanceTotal));
  }

  // 3. Auto-fill saved member info on this device + save on submit
  const persistFields = document.querySelectorAll('.persist-field');
  if (persistFields.length) {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      persistFields.forEach(field => {
        if (saved[field.name]) {
          field.value = saved[field.name];
        }
      });
    } catch (e) {}

    const titheForm = document.getElementById('titheForm');
    if (titheForm) {
      titheForm.addEventListener('submit', () => {
        const toSave = {};
        persistFields.forEach(field => {
          toSave[field.name] = field.value;
        });
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
        } catch (e) {}
      });
    }
  }
});

function clearSavedMemberInfo() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {}
  document.querySelectorAll('.persist-field').forEach(field => {
    if (field.name === 'church_name') {
      field.value = 'Bethel SDA Church Kyanja';
    } else {
      field.value = '';
    }
  });
}

function updateAttendanceTotal() {
  const attInputs = document.querySelectorAll('.att-input');
  const totalBox = document.getElementById('attendanceTotal');
  if (!totalBox) return;

  let sum = 0;
  attInputs.forEach(input => {
    sum += Number(input.value) || 0;
  });
  totalBox.textContent = sum;
}

function stepCount(id, delta) {
  const el = document.getElementById(id);
  if (!el) return;
  const nextVal = Math.max(0, (Number(el.value) || 0) + delta);
  el.value = nextVal;
  updateAttendanceTotal();
}

function dialMerchant(network, merchantCode) {
  const rawTotal = Number(document.getElementById('envelopeTotal')?.dataset.raw || 0);
  if (rawTotal <= 0) {
    alert('Please enter at least one Tithe or Offering amount first.');
    return;
  }

  let ussd = '';
  if (network === 'MTN') {
    ussd = `*165*3*${merchantCode}*${rawTotal}#`;
    document.getElementById('paymentMethod').value = 'MTN MoMo Merchant';
  } else {
    ussd = `*185*9*${merchantCode}*${rawTotal}#`;
    document.getElementById('paymentMethod').value = 'Airtel Money Merchant';
  }

  const preview = document.getElementById('ussdPreview');
  if (preview) {
    preview.textContent = `Dialing ${ussd} (If your phone strips the #, add # and press Call)`;
  }

  window.location.href = 'tel:' + ussd.replace(/#/g, '%23');
}

async function pasteSmsTransactionId() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      alert('Clipboard is empty. Copy your MTN/Airtel confirmation SMS first.');
      return;
    }

    const match = text.match(/(?:ID[:\s]*|Ref[:\s]*)([A-Z0-9.\-]{6,25})/i) || text.match(/\b([A-Z]{2}\d{6}\.\d{4}\.[A-Z0-9]+|\d{9,14})\b/);
    const extracted = match ? match[1] : text.trim().slice(0, 30);

    document.getElementById('transactionRef').value = extracted;
  } catch (err) {
    alert('Please long-press the Transaction ID box and tap Paste.');
  }
}