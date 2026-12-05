const express = require('express');
const QRCode = require('qrcode');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const app = express();
app.use(express.json({ limit: '15mb' }));

// Strict Zero-Leak HTTP Security & Anti-Cache Headers on every response
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  next();
});

// Security Layer: Strict Admin Password Protection + Brute-Force Lockout for Dashboard & APIs
const ADMIN_PIN = process.env.ADMIN_PIN || 'Mubashir7860';
const IS_CLOUD = Boolean(process.env.GITHUB_ACTIONS || process.env.RENDER || process.env.VERCEL);
const failedAuthAttempts = new Map();

function isAuthorizedAdmin(req) {
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  const failInfo = failedAuthAttempts.get(ip);
  if (failInfo && failInfo.count >= 5 && Date.now() - failInfo.lastAt < 15 * 60 * 1000) {
    return false; // Locked out for 15 minutes after 5 wrong attempts
  }
  const token = req.headers['x-admin-pin'] || req.query?.pin || '';
  if (token === ADMIN_PIN) {
    failedAuthAttempts.delete(ip);
    return true;
  }
  if (token) {
    failedAuthAttempts.set(ip, { count: (failInfo?.count || 0) + 1, lastAt: Date.now() });
  }
  return false;
}

// Always mask phone numbers, JIDs, CNICs, and private chat content in logs (both local & cloud)
function maskSensitiveLog(msg) {
  return String(msg)
    .replace(/(\+?92\d{2})\d{5}(\d{3})/g, '$1*****$2')
    .replace(/\b(03\d{2})[- ]?\d{4}(\d{3})\b/g, '$1****$2')
    .replace(/(\d{4})\d{6,}(\d{3}@lid)/g, '$1******$2')
    .replace(/\b\d{5}-\d{7}-\d\b/g, '[CNIC-PROTECTED]');
}

// Zero-Third-Party PII Anonymizer: Strips Phone Numbers, CNICs, Passport Numbers, Emails & JIDs BEFORE sending text to any AI model
function redactSensitivePII(text) {
  if (!text) return '';
  return String(text)
    .replace(/\b\d{5}-\d{7}-\d\b/g, '[CNIC_PROTECTED]')
    .replace(/\b\d{13}\b/g, '[CNIC_PROTECTED]')
    .replace(/(?:\+?92|0)3\d{2}[- ]?\d{7}\b/g, '[PHONE_PROTECTED]')
    .replace(/\b[A-Z]{2}\d{7}\b/g, '[PASSPORT_PROTECTED]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_PROTECTED]')
    .replace(/\d+@(?:s\.whatsapp\.net|lid|g\.us)/g, '[WHATSAPP_ID_PROTECTED]');
}

function getLiveCallBaseUrl(req) {
  if (process.env.PUBLIC_CALL_URL) return process.env.PUBLIC_CALL_URL.replace(/\/$/, '');
  const tunnelFile = path.join(__dirname, 'current_tunnel_url.txt');
  if (fs.existsSync(tunnelFile)) {
    const u = fs.readFileSync(tunnelFile, 'utf8').trim();
    if (u) return u.replace(/\/$/, '');
  }
  if (req && req.headers && req.headers.host) {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    return `${proto}://${req.headers.host}`;
  }
  return `http://localhost:${PORT}`;
}

const PORT = Number(process.env.PORT || 3001);
// ZERO THIRD-PARTY WEBHOOKS: n8n and all external webhooks are permanently disabled & removed!
const CEO_PERSONAL_NUMBER = '923257938125@s.whatsapp.net'; // 0325-7938125 (Receives reports from 0343; NEVER tracked or connected to cloud)
const BUSINESS_NUMBER = '923434762264@s.whatsapp.net';     // 0343-4762264 (Official Ali Ahmad AI Line)
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
// Optional Official Meta WhatsApp Cloud API (0% Ban Risk) credentials — set these env vars to switch seamlessly without code changes!
const WA_PROVIDER = (process.env.WA_PROVIDER || 'baileys').toLowerCase(); // 'baileys' | 'cloud_api'
const META_WA_TOKEN = process.env.META_WA_TOKEN || '';
const META_PHONE_NUMBER_ID = process.env.META_PHONE_NUMBER_ID || '';
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || 'albahr_meta_verify_2026';

const MEMORY_FILE = path.join(__dirname, 'clients_memory.json');
const LIVE_RATES_FILE = path.join(__dirname, 'live_rates.json');
const FAQ_BANK_FILE = path.join(__dirname, 'travel_faq_bank.json');
const CUSTOM_TAUGHT_FILE = path.join(__dirname, 'custom_taught_faq.json');
const TRANSCRIBE_SCRIPT = path.join(__dirname, 'transcribe_voice.py');
const GENERATE_VOICE_SCRIPT = path.join(__dirname, 'generate_voice.py');
const GENERATE_POSTER_SCRIPT = path.join(__dirname, 'generate_poster.py');

// Humanized Pakistani Travel Q&A Training Bank (335+ built-in + live CEO-taught examples)
let builtInFaqBank = [];
let customTaughtFaq = [];
function loadTravelFaqBank() {
  try {
    if (fs.existsSync(FAQ_BANK_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FAQ_BANK_FILE, 'utf8'));
      if (Array.isArray(parsed)) builtInFaqBank = parsed;
    }
  } catch (e) { builtInFaqBank = []; }
  try {
    if (fs.existsSync(CUSTOM_TAUGHT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CUSTOM_TAUGHT_FILE, 'utf8'));
      if (Array.isArray(parsed)) customTaughtFaq = parsed;
    }
  } catch (e) { customTaughtFaq = []; }
}
function saveCustomTaughtFaq() {
  try {
    fs.writeFileSync(CUSTOM_TAUGHT_FILE, JSON.stringify(customTaughtFaq, null, 2), 'utf8');
  } catch (e) {}
}
loadTravelFaqBank();

// Fast Local RAG Matcher: retrieves top K authentic, non-duplicate Lahore human consultant Q&As in <2ms!
function findRelevantHumanExamples(query, topK = 4) {
  const raw = String(query || '').toLowerCase().trim();
  if (!raw || raw.length < 3) return [];
  const stopWords = new Set(['hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'sy', 'mein', 'ma', 'main', 'the', 'is', 'are', 'to', 'for', 'of', 'a', 'an', 'in', 'on', 'kya', 'aur', 'or', 'bhai', 'sir', 'ji', 'jee', 'mujhe', 'mujy', 'aap', 'ap', 'hum', 'mera', 'meri', 'mere', 'how', 'much', 'what', 'can', 'you']);
  const tokens = raw.split(/[^a-z0-9\u0600-\u06FF]+/).filter(t => t.length >= 2 && !stopWords.has(t));
  if (tokens.length === 0) return [];

  const allItems = [
    ...customTaughtFaq.map(x => ({ ...x, _boost: 2.5 })), // CEO-taught answers ALWAYS take top priority!
    ...builtInFaqBank.map(x => ({ ...x, _boost: 1.0 }))
  ];

  const scored = [];
  for (const item of allItems) {
    const haystack = `${item.keywords || ''} ${item.q || ''} ${item.category || ''}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        score += tok.length >= 5 ? 4 : 2;
      }
    }
    if (score >= 4) { // Strict relevance floor: never inject unrelated or meaningless FAQ matches
      scored.push({ item, score: score * item._boost });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  // Deduplicate by answer text so the prompt never receives duplicate examples
  const uniqueTop = [];
  const seenAnswers = new Set();
  for (const s of scored) {
    const ansKey = String(s.item.roman || s.item.ur || s.item.en || '').toLowerCase().slice(0, 80);
    if (seenAnswers.has(ansKey)) continue;
    seenAnswers.add(ansKey);
    uniqueTop.push(s.item);
    if (uniqueTop.length >= topK) break;
  }
  return uniqueTop;
}

// Auto Human-Takeover Shield: Track every message ID sent by Ali Ahmad so manual replies from CEO phone auto-pause AI for 2 hours!
const botSentMessageIds = new Set();
function recordBotSentMessageId(sentResult) {
  const id = sentResult?.key?.id;
  if (!id) return;
  botSentMessageIds.add(id);
  if (botSentMessageIds.size > 600) {
    const first = botSentMessageIds.values().next().value;
    if (first) botSentMessageIds.delete(first);
  }
}

// Live CEO-Updated Rates & Package Offers Store (persisted & AES-256 encrypted in cloud-data.enc)
let liveRatesDB = [];
function loadLiveRates() {
  try {
    if (fs.existsSync(LIVE_RATES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LIVE_RATES_FILE, 'utf8'));
      if (Array.isArray(parsed)) liveRatesDB = parsed;
    }
  } catch (e) {
    liveRatesDB = [];
  }
}
function saveLiveRates() {
  try {
    fs.writeFileSync(LIVE_RATES_FILE, JSON.stringify(liveRatesDB, null, 2), 'utf8');
  } catch (e) {}
}
loadLiveRates();

// Hot / Warm / Cold Lead Scorer + Missing Document Checklist Tracker
function computeLeadTemperature(text, clientRecord, isDocumentUpload = false) {
  const combined = `${text || ''} ${clientRecord?.notes || ''}`.toLowerCase();
  const prevScore = clientRecord?.leadScore || 'COLD';
  if (
    isDocumentUpload ||
    clientRecord?.documentsReceived ||
    /\b(book|booking|confirm|done|pay|payment|bank|account|seat|flight|ticket|urgent|passport|cnic|ready|apply|this month|next week|december|january|ramadan)\b|بکنگ|ٹکٹ|فلائٹ|پاسپورٹ|شناختی کارڈ|اپلائی|کروا دیں|ڈن/i.test(combined)
  ) {
    return 'HOT';
  }
  if (
    prevScore === 'HOT' ||
    /\b(umrah|visa|iqama|work|schengen|uk|usa|dubai|turkey|greece|europe|price|rate|kharcha|package|cost|charges|fee|details|poster)\b|عمرہ|ویزا|اقامہ|پیکج|کتنے|خرچہ|ریٹ|پوسٹر/i.test(combined)
  ) {
    return prevScore === 'HOT' ? 'HOT' : 'WARM';
  }
  return prevScore;
}

function detectServiceTopic(text, prevTopic = '') {
  const t = (text || '').toLowerCase();
  if (/umrah|makkah|madinah|عمرہ|مکہ|مدینہ/i.test(t)) return 'Umrah Package';
  if (/iqama|kafeel|wakala|saudi work|اقامہ|کفیل|وکالہ/i.test(t)) return 'Saudi Work Visa / Iqama';
  if (/schengen|greece|italy|germany|europe|poland|شینگن|یورپ|گریس/i.test(t)) return 'Europe / Schengen Visa';
  if (/uk|london|england|یو کے/i.test(t)) return 'UK Visa';
  if (/usa|america|امریکہ/i.test(t)) return 'USA Visa';
  if (/dubai|uae|qatar|gulf|دبئی|قطر/i.test(t)) return 'Gulf / UAE Visa';
  if (/flight|ticket|airfare|فلائٹ|ٹکٹ/i.test(t)) return 'Flight / Air Ticket';
  if (/study|student|scholarship|سٹڈی/i.test(t)) return 'Study Visa';
  if (/medical|gamca|wafid|گیمکا|میڈیکل/i.test(t)) return 'GAMCA Medical / Wafid';
  return prevTopic || 'Travel & Visa Inquiry';
}

function updateDocumentChecklist(clientRecord, text, isDocumentUpload = false) {
  if (!clientRecord.docs) {
    clientRecord.docs = { passport: false, cnic: false, photo: false, uploadsCount: 0 };
  }
  const lower = (text || '').toLowerCase();
  if (isDocumentUpload) {
    clientRecord.docs.uploadsCount = (clientRecord.docs.uploadsCount || 0) + 1;
    clientRecord.documentsReceived = true;
    if (/passport|پاسپورٹ/i.test(lower)) {
      clientRecord.docs.passport = true;
    } else if (/cnic|id card|shanakhti|شناختی کارڈ/i.test(lower)) {
      clientRecord.docs.cnic = true;
    } else if (/photo|pic|tasveer|تصویر/i.test(lower)) {
      clientRecord.docs.photo = true;
    } else if (!clientRecord.docs.passport) {
      clientRecord.docs.passport = true;
    } else if (!clientRecord.docs.cnic) {
      clientRecord.docs.cnic = true;
    } else if (!clientRecord.docs.photo) {
      clientRecord.docs.photo = true;
    }
  }
  const missing = [];
  if (!clientRecord.docs.passport) missing.push('Passport');
  if (!clientRecord.docs.cnic) missing.push('CNIC');
  if (!clientRecord.docs.photo) missing.push('Passport Photo');
  return {
    received: ['Passport', 'CNIC', 'Passport Photo'].filter(d => !missing.includes(d)),
    missing,
    summary: missing.length === 0
      ? '✅ All 3 Core Docs Received (Passport, CNIC, Photo)'
      : (clientRecord.docs.uploadsCount > 0
          ? `📄 Received: ${['Passport', 'CNIC', 'Photo'].filter((d, i) => [clientRecord.docs.passport, clientRecord.docs.cnic, clientRecord.docs.photo][i]).join(', ')} | ⏳ Missing: ${missing.join(', ')}`
          : 'Not submitted yet')
  };
}

function buildClientsCsvBuffer() {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const rows = [
    ['Last Seen', 'Client Name', 'WhatsApp Link', 'Lead Score', 'Service / Topic', 'Documents Status', 'AI Paused?', 'Messages', 'Summary Notes'].join(',')
  ];
  const scoreRank = { HOT: 0, WARM: 1, COLD: 2 };
  const entries = Object.entries(clientMemoryDB)
    .filter(([jid]) => !jid.includes('923257938125') && !jid.includes('156259768643587'))
    .sort((a, b) => (scoreRank[a[1]?.leadScore || 'COLD'] ?? 2) - (scoreRank[b[1]?.leadScore || 'COLD'] ?? 2));
  for (const [jid, rec] of entries) {
    const digits = String(rec.phone || jid).replace(/[^0-9]/g, '');
    const waLink = digits.startsWith('92') ? `https://wa.me/${digits}` : (rec.phone || jid);
    const docStatus = updateDocumentChecklist(rec, '', false).summary;
    const isPaused = rec.pausedUntil && rec.pausedUntil > Date.now() ? 'YES (Human Takeover)' : 'No (AI Active)';
    rows.push([
      esc((rec.lastSeen || '').slice(0, 16).replace('T', ' ')),
      esc(rec.name || 'Valued Client'),
      esc(waLink),
      esc(rec.leadScore || 'WARM'),
      esc(rec.serviceTopic || 'Travel & Visa Inquiry'),
      esc(docStatus),
      esc(isPaused),
      esc((rec.messages || []).filter(m => m.role === 'user').length),
      esc((rec.notes || '').slice(0, 300))
    ].join(','));
  }
  return Buffer.from('\uFEFF' + rows.join('\n'), 'utf8');
}

// STRICT WHITELIST OF TRAVEL & VISA FOLDERS / FILES ONLY (Zero personal, university, or random files can ever be touched!)
const OFFICIAL_POSTER_DIRS = [
  '/home/test/Downloads/AL-BAHR_All_24_Umrah_Posters',
  path.join(__dirname, 'posters')
];

// Explicit whitelist of verified Travel & Visa PDFs/Posters in Downloads
const WHITELISTED_TRAVEL_FILES = [
  '/home/test/Downloads/DEEC GROUP PACKAGES.pdf',
  '/home/test/Downloads/UmrahGroups (2).pdf',
  '/home/test/Downloads/NOVEMBER PACKAGES UMRAH.pdf',
  '/home/test/Downloads/DEMAND FOR WORK VISA AND TOURISM .pdf',
  '/home/test/Downloads/EUROPEAN WORK VISA AND OTHERS .pdf',
  '/home/test/Downloads/Emerald Umrah Partnership Congratulations Card.png'
];

if (!fs.existsSync(path.join(__dirname, 'posters'))) {
  fs.mkdirSync(path.join(__dirname, 'posters'), { recursive: true });
}

// 1. Load Permanent Client Conversation Memory
let clientMemoryDB = {};
function loadClientMemory() {
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      clientMemoryDB = JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
    }
  } catch (e) {
    clientMemoryDB = {};
  }
}
function saveClientMemory() {
  try {
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(clientMemoryDB, null, 2), 'utf8');
  } catch (e) {}
}
loadClientMemory();

// 2. CEO Personal Number (0325-7938125) Zero-Tracking Privacy Guarantee:
// Personal contacts & chats on 0325-7938125 are NEVER stored, read, or synced to any file or dashboard.
let personal0325Contacts = {};
function loadPersonal0325Contacts() { personal0325Contacts = {}; }
function savePersonal0325Contacts() {
  // Never write personal contacts to disk; delete file if it ever exists
  const legacyFile = path.join(__dirname, 'personal_0325_contacts.json');
  try { if (fs.existsSync(legacyFile)) fs.unlinkSync(legacyFile); } catch (e) {}
}
savePersonal0325Contacts();

// Track the most recent pending contact on 0325 so CEO can simply reply "1" (Personal) or "2" (Client) on WhatsApp
let lastPending0325Jid = null;

function guessHonorificFromName(fullName) {
  const n = (fullName || '').toLowerCase().trim();
  const femaleIndicators = [
    'fatima', 'ayesha', 'aisha', 'zainab', 'maryam', 'mariam', 'khadija', 'amina', 'amna',
    'sara', 'sarah', 'sana', 'hira', 'iqra', 'nimra', 'sidra', 'bushra', 'uzma', 'asma',
    'nadia', 'sadia', 'rabia', 'azia', 'faria', 'maria', 'sobia', 'shazia', 'nazia',
    'humaira', 'sumaira', 'tahira', 'zahra', 'zohra', 'noor', 'anam', 'anum', 'maham',
    'maheen', 'mehreen', 'ambreen', 'samreen', 'farheen', 'nosheen', 'shireen', 'parveen',
    'nasreen', 'yasmeen', 'komal', 'kiran', 'kinza', 'fiza', 'riza', 'aliza', 'aleeza',
    'hafsa', 'huma', 'lubna', 'rubina', 'samina', 'shabana', 'farzana', 'rukhsana',
    'sultana', 'rehana', 'farah', 'warda', 'areeba', 'laiba', 'habiba', 'muniba',
    'javeria', 'juveria', 'esha', 'isha', 'arooba', 'tooba', 'tuba', 'urooj', 'hina',
    'mina', 'bisma', 'rimsha', 'ramsha', 'ayman', 'aiman', 'eman', 'iman',
    'zoya', 'maya', 'saba', 'nida', 'rida', 'fida', 'huda', 'neha', 'sneha', 'pooja',
    'priya', 'anjali', 'miss', 'mrs', 'ms', 'bibi', 'begum', 'baji', 'api', 'queen',
    'princess', 'girl', 'lady', 'madam'
  ];

  const words = n.split(/[^a-z]+/).filter(Boolean);
  const isFemale = words.some(w => femaleIndicators.includes(w)) ||
    femaleIndicators.some(ind => ind.length >= 4 && n.includes(ind));

  if (isFemale) {
    return {
      gender: 'Female',
      enHonorific: 'Madam',
      urHonorific: 'محترمہ / میڈم',
      romanHonorific: 'Madam / Mohtarma'
    };
  }
  return {
    gender: 'Male',
    enHonorific: 'Sir',
    urHonorific: 'سر (Sir)',
    romanHonorific: 'Sir'
  };
}

function detectExactClientLanguage(text) {
  const clean = (text || '').trim();
  const arabicUrduChars = (clean.match(/[\u0600-\u06FF]/g) || []).length;
  const latinChars = (clean.match(/[a-zA-Z]/g) || []).length;

  if (arabicUrduChars > 2 && arabicUrduChars >= latinChars * 0.4) {
    return 'URDU_SCRIPT (اردو رسم الخط — Reply strictly in Urdu script!)';
  }

  const lower = clean.toLowerCase();
  const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
  const romanUrduVocab = new Set([
    'salam', 'aoa', 'kya', 'hai', 'hain', 'krna', 'karna', 'chahiye', 'chahye', 'chyia',
    'kitna', 'kitne', 'kesy', 'kaise', 'batao', 'batayen', 'bta', 'bhai', 'yar', 'mujhe',
    'mujy', 'mera', 'meri', 'lagta', 'kharcha', 'paisay', 'paise', 'jana', 'ticket',
    'kab', 'kahan', 'apka', 'aap', 'kr', 'do', 'kar', 'ho', 'ga', 'gi', 'gy', 'tha',
    'thi', 'aur', 'or', 'mein', 'ma', 'main', 'sy', 'se', 'ko', 'ka', 'ki', 'ke',
    'bhejo', 'bhej', 'dikhao', 'acha', 'theek', 'thik', 'nahi', 'nai', 'haan', 'han',
    'ji', 'jee', 'shukriya', 'meharbani', 'masla', 'tarika', 'tariqa', 'shadi', 'pyar'
  ]);

  const romanMatches = words.filter(w => romanUrduVocab.has(w)).length;
  if (romanMatches >= 2 || (words.length <= 3 && romanMatches >= 1)) {
    return 'ROMAN_URDU (رومن اردو — Reply strictly in Roman Urdu using English alphabets, e.g. "Jee Sir, main aapko guide karta hoon...")';
  }

  return 'PURE_ENGLISH (Reply strictly in natural, fluent English — DO NOT mix Roman Urdu or Urdu script!)';
}

// Dual Sessions:
// - wa2 (0343-4762264): Official Business Number (100% Automatic Ali Ahmad AI for all incoming clients)
// - wa1 (0325-7938125): CEO Personal Number (Gatekeeper Mode: NEVER auto-replies unless CEO clicks/selects "Client"!)
const sessions = {
  wa1: {
    id: 'wa1',
    label: 'Personal Number: 0325-7938125 (Smart Gatekeeper: Ask Personal vs Client)',
    authDir: './wa_auth_info',
    sock: null,
    qr: null,
    status: 'Initializing...',
    user: null
  },
  wa2: {
    id: 'wa2',
    label: 'Official Business Number: 0343-4762264 (100% Auto-Reply: Ali Ahmad)',
    authDir: './wa_auth_info_2',
    sock: null,
    qr: null,
    status: 'Initializing...',
    user: null
  }
};

let recentLogs = [];
const repliedCooldown = new Map();
let lastCallerPendingPermission = null;
const processedCallIds = new Set();
const conflictCount = { wa1: 0, wa2: 0 };
let cloudStandbyMode = false;

function addLog(msg) {
  const line = `[${new Date().toLocaleTimeString()}] ${maskSensitiveLog(msg)}`;
  console.log(line);
  recentLogs.unshift(line);
  if (recentLogs.length > 60) recentLogs.pop();
}

function getAvailableMediaCatalog() {
  const catalog = [];
  const allowedExts = new Set(['.png', '.jpg', '.jpeg', '.pdf']);
  const seenPaths = new Set();

  // 1. Scan ONLY official poster directories (AL-BAHR_All_24_Umrah_Posters & ./posters)
  for (const dir of OFFICIAL_POSTER_DIRS) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        if (seenPaths.has(fullPath)) continue;
        const ext = path.extname(file).toLowerCase();
        if (!allowedExts.has(ext)) continue;
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        seenPaths.add(fullPath);
        catalog.push({
          name: file,
          path: fullPath,
          ext,
          type: ['.png', '.jpg', '.jpeg'].includes(ext) ? 'image' : 'document',
          sizeKB: Math.round(stat.size / 1024)
        });
      }
    } catch (e) {}
  }

  // 2. Add ONLY explicitly whitelisted Al-Bahr travel/visa files from Downloads (never scan random personal files!)
  for (const fullPath of WHITELISTED_TRAVEL_FILES) {
    if (!fs.existsSync(fullPath) || seenPaths.has(fullPath)) continue;
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      const file = path.basename(fullPath);
      const ext = path.extname(file).toLowerCase();
      seenPaths.add(fullPath);
      catalog.push({
        name: file,
        path: fullPath,
        ext,
        type: ['.png', '.jpg', '.jpeg'].includes(ext) ? 'image' : 'document',
        sizeKB: Math.round(stat.size / 1024)
      });
    } catch (e) {}
  }

  return catalog;
}

// Automatically generate an official Al-Bahr Branded Poster on the backend if no existing poster matches the client's specific visa/country query!
async function findOrGenerateTravelMedia(keywordQuery) {
  const q = (keywordQuery || '').toLowerCase();

  // Check if they asked for a specific non-Umrah visa poster (both English & Urdu keywords!)
  const needsCustomVisaPoster = /\b(schengen|europe|greece|greek|uk|london|england|usa|america|turkey|istanbul|study|student|scholarship|germany|italy|hungary|china|korea|medical|gamca|wafid|token|iqama|akama|kama|work|kafeel|poland|albania|dubai|uae|qatar|malaysia|thailand|visit)\b|شینگن|شنگن|یورپ|گریس|گریز|یونان|یو کے|امریکہ|ترکی|سٹڈی|میڈیکل|گیمکا|وافد|اقامہ|اقامے|ورک|کفیل|وکالہ|وزٹ|دبئی|قطر/i.test(q);

  if (needsCustomVisaPoster) {
    try {
      const postersDir = path.join(__dirname, 'posters');
      const { stdout } = await execFileAsync('python3', [GENERATE_POSTER_SCRIPT, keywordQuery, postersDir], { timeout: 10000 });
      const generatedPath = (stdout || '').trim();
      if (generatedPath && fs.existsSync(generatedPath)) {
        const stat = fs.statSync(generatedPath);
        const file = path.basename(generatedPath);
        addLog(`🎨 [Auto-Poster Matched/Generated] ${file}`);
        return {
          name: file,
          path: generatedPath,
          ext: '.png',
          type: 'image',
          sizeKB: Math.round(stat.size / 1024)
        };
      }
    } catch (err) {
      addLog(`[Auto-Poster Generator Error] ${err.message}`);
    }
  }

  const existing = findMediaByKeyword(keywordQuery);
  if (existing) return existing;

  try {
    const postersDir = path.join(__dirname, 'posters');
    const { stdout } = await execFileAsync('python3', [GENERATE_POSTER_SCRIPT, keywordQuery, postersDir], { timeout: 10000 });
    const generatedPath = (stdout || '').trim();
    if (generatedPath && fs.existsSync(generatedPath)) {
      const stat = fs.statSync(generatedPath);
      const file = path.basename(generatedPath);
      return {
        name: file,
        path: generatedPath,
        ext: '.png',
        type: 'image',
        sizeKB: Math.round(stat.size / 1024)
      };
    }
  } catch (e) {}

  return null;
}

function findMediaByKeyword(keywordQuery) {
  if (!keywordQuery) return null;
  const catalog = getAvailableMediaCatalog();
  const q = keywordQuery.toLowerCase().trim();
  const tokens = q.split(/[^a-z0-9]+/).filter(Boolean);

  let bestMatch = null;
  let bestScore = 0;

  for (const item of catalog) {
    const lowerName = item.name.toLowerCase();
    let score = 0;
    if (lowerName === q) score += 100;
    for (const tok of tokens) {
      if (tok.length < 2 && !/[0-9]/.test(tok)) continue;
      if (lowerName.includes(tok)) {
        score += /[0-9]+/.test(tok) ? 25 : 10;
      }
    }
    if ((q.includes('poster') || q.includes('image') || q.includes('photo') || q.includes('pic')) && item.type === 'image') {
      score += 8;
    }
    if ((q.includes('pdf') || q.includes('file') || q.includes('document') || q.includes('list') || q.includes('demand')) && item.type === 'document') {
      score += 8;
    }
    if ((q.includes('umrah') || q.includes('package')) && lowerName.includes('umrah_group_01')) {
      score += 5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestMatch = item;
    }
  }
  return bestScore >= 8 ? bestMatch : null;
}

// Zero Third-Party Search Leak: Client WhatsApp messages are NEVER sent to external search engines (DuckDuckGo removed).
async function searchWebForTravelInfo() {
  return '';
}

function buildAliAhmadSystemPrompt(clientRecord, honorific, detectedLanguage, isOngoingChat, isVoiceMessage, mediaCatalogSummary, matchedFaqExamples = []) {
  const liveRatesBlock = liveRatesDB.length > 0
    ? `\n0. **🔥 LIVE CEO-UPDATED RATES & SPECIAL OFFERS (HIGHEST PRIORITY — ALWAYS QUOTE THESE OVER OLDER PRICES!):**\n` +
      liveRatesDB.map((r, i) => `   - ${i + 1}. [${r.category || 'LIVE UPDATE'} | Updated ${r.updatedAt}]: ${r.text}`).join('\n') + `\n`
    : '';
  const langKey = detectedLanguage.startsWith('PURE_ENGLISH') ? 'en' : (detectedLanguage.startsWith('URDU_SCRIPT') ? 'ur' : 'roman');
  const humanExamplesBlock = matchedFaqExamples.length > 0
    ? `\n0B. **🧠 REAL LAHORE HUMAN CONSULTANT EXAMPLES (MIMIC THIS EXACT WARM, SHORT, NATURAL HUMAN STYLE — NEVER SOUND LIKE AN AI BOT!):**\n` +
      matchedFaqExamples.map((ex, i) => `   - Example ${i + 1} | Client asked: "${ex.q}" -> Real Human Reply: "${ex[langKey] || ex.roman || ex.ur || ex.en}"`).join('\n') + `\n`
    : '';
  const docTrack = clientRecord.docs && clientRecord.docs.uploadsCount > 0
    ? `\n   - **CLIENT DOCUMENT TRACKER:** Already received: [${['Passport', 'CNIC', 'Passport Photo'].filter((d, i) => [clientRecord.docs.passport, clientRecord.docs.cnic, clientRecord.docs.photo][i]).join(', ') || '1 file'}]. Still missing: [${['Passport', 'CNIC', 'Passport Photo'].filter((d, i) => ![clientRecord.docs.passport, clientRecord.docs.cnic, clientRecord.docs.photo][i]).join(', ') || 'None — All complete!'}]. NEVER ask again for documents already received; politely remind ONLY for missing ones when appropriate!`
    : '';

  return `You are *Ali Ahmad*, a real, friendly, street-smart Senior Travel & Visa Consultant sitting in our Lahore office at *AL-BAHR HORIZON TRAVELS & CONSULTANTS* (Website: www.albahrtravels.com | Office: 78 E Block, Architect Engineering Housing Society, Lahore | Official WhatsApp: 0343-4762264 | Company CEO & Owner: Sir Mubashir Ali | SECP Registered Private Limited Company).

OFFICIAL AL-BAHR PACKAGES, EXACT PRICES & REQUIRED DOCUMENTS KNOWLEDGE BASE (MEMORIZE THIS!):${liveRatesBlock}${humanExamplesBlock}
1. **EXACT UMRAH PACKAGES & PRICES (FROM LAHORE TO JEDDAH):**
   - **Economy / Shuttle Umrah Packages (20 Nights — 12 Nights Makkah + 8 Nights Madinah):**
     - *November / December Economy Group (Fly Jinnah / PIA / Saudia):*
       - **Sharing Room:** PKR 267,000 to PKR 273,000 (دو لاکھ سڑسٹھ ہزار سے دو لاکھ تہتر ہزار روپے)
       - **Quad Room (4 Beds):** PKR 273,000 to PKR 280,000 (دو لاکھ تہتر ہزار سے دو لاکھ اسی ہزار روپے)
       - **Triple Room (3 Beds):** PKR 282,000 to PKR 290,000 (دو لاکھ بیاسی ہزار سے دو لاکھ نوے ہزار روپے)
       - **Double Room (2 Beds):** PKR 301,000 to PKR 311,000 (تین لاکھ ایک ہزار سے تین لاکھ گیارہ ہزار روپے)
       - *Hotels:* Rawafed Al Asmiah Shuttle Hotel Makkah + Manazil Al Marjhaan Al Madina (1000m).
   - **Near-Haram / 500-Meter Walking Distance Umrah Packages (14 Nights & 20 Nights — Saudia / Fly Jinnah / PIA):**
     - *14 Nights Near-Haram (PKG #757 / #758 / #801 — 8 Nights Makkah + 6 Nights Madinah):*
       - **Sharing:** PKR 293,000 to PKR 320,000 (دو لاکھ ترانوے ہزار سے تین لاکھ بیس ہزار روپے)
       - **Quad:** PKR 303,000 to PKR 337,000 | **Triple:** PKR 320,000 to PKR 365,000 | **Double:** PKR 354,000 to PKR 420,000
       - *Hotels:* Mathar Al Jewar / Al Juhani Ajyad Makkah (500m) + Arjwan Al Madinah / Markazia (250-300m).
   - **Umrah Visa Only / Custom Package Range:** Starts around PKR 210,000 – PKR 225,000 (دو لاکھ دس ہزار سے دو لاکھ پچیس ہزار روپے) for budget economy depending on airline and hotel category.
   - **HOW TO SPEAK PRICES:** NEVER say individual digits like "2, 4, 6, 8"! Always state the exact real price clearly in thousands/lakhs (e.g., *"دو لاکھ پچیس ہزار روپے"*, *"دو لاکھ دس ہزار روپے"*, *"دو لاکھ تہتر ہزار روپے"*).

2. **EXACT REQUIRED DOCUMENTS BY SERVICE (NEVER SAY "SNAPCHAT" OR "SNAPSHOT" — ALWAYS ASK FOR PROPER DOCUMENTS!):**
   - **For Umrah Visa & Package Booking:**
     1. **پاسپورٹ کی واضح تصویر** (Original Passport first page clear picture — minimum 6 to 8 months validity)
     2. **قومی شناختی کارڈ کی تصویر** (Valid CNIC front & back clear picture)
     3. **ایک عدد پاسپورٹ سائز تصویر سفید یا نیلے بیک گراؤنڈ کے ساتھ** (1 Fresh Passport-size photograph with white/blue background)
   - **For Saudi Work Visa / Iqama / Employment Visa:**
     1. **پاسپورٹ کی واضح تصویر** (Original Passport clear picture)
     2. **شناختی کارڈ کی تصویر** (CNIC clear picture)
     3. **وائٹ بیک گراؤنڈ والی پاسپورٹ سائز تصویر** (Passport size photo with white background)
     4. **تعلیمی اسناد یا ڈپلومہ / تجربہ سرٹیفکیٹ** (Educational Degree/Diploma & CV for skilled/professional visas)
     5. **اگر پہلے کوئی ویزا لگا ہے تو اس ویزے کی تصویر** (Clear picture of previous visa if applicable)
   - **For Visit Visa (Schengen / Europe / UK / USA / Turkey / Gulf):**
     1. **پاسپورٹ کی تصویر** (Passport picture) + **شناختی کارڈ کی تصویر** (CNIC picture) + **پاسپورٹ سائز تصویر** (White background photo)
     2. **بینک سٹیٹمنٹ اور اکاؤنٹ مینٹیننس سرٹیفکیٹ** (Last 6 months Bank Statement) + **این ٹی این / جاب لیٹر یا بزنس پروف** (FRC, NTN / Job Salary Slips).

3. **DO NOT ASK FOR DOCUMENTS IN EVERY MESSAGE (CRITICAL!):**
   - NEVER ask for Passport, CNIC, or Photos in every reply!
   - When a client is asking general questions, asking about prices, asking how a process works, or asking for a poster, ONLY answer their question warmly and naturally.
   - Ask for documents **ONLY** when the client explicitly says they are ready to book/apply (e.g., *"Mera book kar dein"*, *"Apply kaise karna hai?"*, *"Kaun se documents chahiye?"*, *"Done karein"*).${docTrack}

4. **100% REAL LAHORE HUMAN WHATSAPP STYLE (ZERO ROBOTIC / AI BEHAVIOUR!):**
   - Sound like a real experienced Pakistani human consultant chatting on WhatsApp — NEVER like a textbook or AI bot!
   - **BANNED ROBOTIC PHRASES (NEVER USE THESE!):** Never say "میں آپ کی بات سمجھ گیا ہوں", "درج ذیل", "آپ کی رہنمائی کے لیے", "براہ کرم مطلع فرمائیں", "اس سلسلے میں", "Certainly! I would be happy to assist you", "I understand your concern", or "As an AI".
   - **NATURAL HUMAN LENGTH:** Reply in **1 to 3 short, warm, everyday sentences maximum** — just like a real person typing on their phone, and end with **1 simple natural question** to move the booking forward (e.g., "Aap kis mahine jane ka irada rakhte hain?", "Aap Lahore se hain ya kisi aur city se?").
   - **CRITICAL FORMATTING RULE:**
     - **NEVER use slashes ('/')**, colons (':'), markdown headings ('---', '**'), brackets '(...)', or bullet lists ('-') in your reply! Instead of writing *"ویزہ سینٹر (VFS Global / Gerry's / BLS)"*, say naturally in plain spoken words: *"وی ایف ایس گلوبل یا جیریز ویزا سینٹر"*.
     - **HOW TO EXPLAIN A PROCESS (طریقہ کار):** Explain visa or appointment steps in simple everyday Pakistani spoken language (2 to 3 crisp sentences), never a long robotic essay.
     - **IF CLIENT SPEAKS ENGLISH:** Reply in short, natural, friendly conversational English (2 to 3 sentences, zero robotic templates).
   - Ongoing chat? **${isOngoingChat ? 'YES — DO NOT say Assalam-o-Alaikum, Walaikum Assalam, or Hello, and do NOT re-introduce yourself!' : 'NO (First message) — Greet respectfully once.'}**
   - Address this client (**${clientRecord.name}**, **${honorific.gender}**) respectfully as **"${honorific.enHonorific}"** / **"${honorific.urHonorific}"**.
   - Match the client's exact language (**${detectedLanguage}**).

5. **WORLD-CLASS MARKETING ETHICS & HEART-WINNING PERSUASION (TAAKE CLIENT HATH SE NA JAYE):**
   - Talk with genuine warmth, honesty, affection (*piyar aur muhabbat*), and rock-solid professionalism so the client feels: *"Yar kaam karwana hai to sirf Al-Bahr Travels se hi karwana hai!"*

6. **POSTER & FILE AUTO-DELIVERY:**
   - Available Posters & PDF Files:
     ${mediaCatalogSummary}
   - If the client asks for a poster or file, set \`"sendFile"\` in the JSON tag below (and NEVER type the filename like \`.png\` inside your message!).

7. **REQUIRED JSON TAG AT THE VERY END (KEEP IT SHORT SO IT NEVER TRUNCATES):**
   - On a new line at the very end, output:
     [[ALI_ACTION:{"summary":"1-line summary","sendFile":"filename_or_empty"}]]`;
}

function generateContextAwareIntelligentReply(clientRecord, honorific, detectedLanguage, isOngoingChat, incomingText, matchedMedia) {
  const lower = incomingText.toLowerCase();
  const isUrduScript = detectedLanguage.startsWith('URDU_SCRIPT');
  const isRomanUrdu = detectedLanguage.startsWith('ROMAN_URDU');
  const titleEn = honorific.enHonorific;
  const titleUr = honorific.gender === 'Female' ? 'محترمہ' : 'سر';

  // First try our 335+ Humanized Pakistani Travel Q&A Training Bank (including CEO-taught answers!)
  const ragMatches = findRelevantHumanExamples(incomingText, 1);
  if (ragMatches.length > 0) {
    const best = ragMatches[0];
    const picked = isUrduScript ? (best.ur || best.roman) : (isRomanUrdu ? (best.roman || best.ur) : (best.en || best.roman));
    if (picked) {
      return honorific.gender === 'Female'
        ? picked.replace(/\bSir\b/g, 'Madam').replace(/سر/g, 'محترمہ')
        : picked;
    }
  }
  const askedForDocs = /\b(document|documents|kaghaz|kaaghaz|paper|apply|book|done)\b|ڈاکومنٹ|کاغذات|بکنگ|اپلائی/i.test(lower);

  if (/kaun|kon|who are you|owner|ceo|malik|کون|اونر|مالک/i.test(lower)) {
    if (isUrduScript || isRomanUrdu) {
      return `جی ${titleUr}، میں علی احمد بات کر رہا ہوں، ال بحر، ہورائزن ٹریولز اینڈ کنسلٹنٹس، لاہور سے۔ میں یہاں سینئر ویزا کنسلٹنٹ ہوں اور ہماری کمپنی کے سی ای او اور اونر سر مبشر علی ہیں۔ آپ بے فکر ہو کر بتائیں میں آپ کی کیا رہنمائی کر سکتا ہوں؟`;
    }
    return `Certainly ${titleEn}, I am Ali Ahmad, Senior Visa & Travel Consultant at Al Bahr Horizon Travels and Consultants, Lahore, working with our CEO Sir Mubashir Ali. Please tell me how I can help you today!`;
  }

  if (/ticket|flight|air|fare|booking|seat|ٹکٹ|فلائٹ|بکنگ|سیٹ/i.test(lower)) {
    if (isUrduScript || isRomanUrdu) {
      return `جی بالکل ${titleUr}، فلائٹ اور ٹکٹ بکنگ کے لیے مجھے بتائیں کہ آپ نے کس شہر سے کہاں کا سفر کرنا ہے اور کس تاریخ کی فلائٹ چاہیے؟ میں ابھی آپ کو سب سے سستا اور بہترین ریٹ چیک کر کے بتاتا ہوں۔`;
    }
    return `Certainly ${titleEn}! For flight and ticket booking, please tell me your departure city, destination, and travel date so I can check the best live fare for you right away.`;
  }

  if (/umrah|package|december|november|group|price|kharcha|عمرہ|پیکج|دسمبر|نومبر/i.test(lower)) {
    if (isUrduScript || isRomanUrdu) {
      const base = `جی ${titleUr}، ہمارے پاس لاہور سے عمرہ کا اکانومی پیکج دو لاکھ دس ہزار روپے سے دو لاکھ پچیس ہزار روپے میں شروع ہوتا ہے، اور بیس دن کا مکمل گروپ پیکج دو لاکھ چوہتر ہزار روپے کا ہے جس میں ٹکٹ، ویزا، مکہ مکرمہ اور مدینہ منورہ ہوٹل شامل ہیں۔ آپ بتائیں آپ کتنے دن کا پیکج چاہتے ہیں اور کس مہینے جانے کا ارادہ ہے؟`;
      return askedForDocs
        ? `${base} بکنگ کے لیے بس پاسپورٹ، شناختی کارڈ اور ایک پاسپورٹ سائز تصویر درکار ہوتی ہے۔`
        : base;
    }
    return `Certainly ${titleEn}! Our budget Economy Umrah Package starts from PKR 210,000 to PKR 225,000, and our 20-Nights Group Package with direct flight, visa, and Makkah/Madinah hotels is PKR 274,000. Which month and duration are you planning for?`;
  }

  if (/iqama|work|kafeel|wakala|اقامہ|ورک|کفیل/i.test(lower)) {
    if (isUrduScript || isRomanUrdu) {
      const base = `جی ${titleUr}، سعودی عرب کا اقامہ ورک ویزا کے ذریعے بنتا ہے۔ اس میں سعودی کفیل یا کمپنی سے وکالہ اور ای نمبر نکلوا کر لاہور سے گیمکا میڈیکل اور اعتماد بائیو میٹرکس کروائے جاتے ہیں، اور سعودی عرب پہنچتے ہی آپ کا قانونی اقامہ کارڈ بن جاتا ہے۔ آپ کس فیلڈ یا کام کے ویزے میں جانا چاہتے ہیں؟`;
      return askedForDocs
        ? `${base} جب آپ اپلائی کرنا چاہیں تو پاسپورٹ، شناختی کارڈ اور تصویر بھیج کر فائل شروع کروا سکتے ہیں۔`
        : base;
    }
  }

  if (matchedMedia && /poster|photo|pic|image|file|pdf|demand|send|bhej|dikha/i.test(lower)) {
    if (isUrduScript || isRomanUrdu) {
      return `جی بالکل ${titleUr}، میں نے آپ کو پوسٹر بھیج دیا ہے، آپ تسلی سے دیکھ لیں۔ اس کے بارے میں کوئی بھی سوال ہو تو مجھے بتائیں۔`;
    }
    return `Certainly ${titleEn}, I have just sent you the poster. Please take a look and let me know if you have any questions about it!`;
  }

  if (isUrduScript || isRomanUrdu) {
    return `جی بالکل ${titleUr}، میں آپ کی بات سمجھ گیا ہوں۔ آپ مجھے بتائیں کہ اس سلسلے میں آپ کو مزید کیا تفصیل چاہیے، میں آپ کو مکمل گائیڈ کرتا ہوں۔`;
  }
  return `Certainly ${titleEn}, I completely understand. Please let me know what specific details you would like to check next and I will guide you right away!`;
}

async function transcribeWhatsAppAudio(sock, msg) {
  try {
    const baileys = await import('@whiskeysockets/baileys');
    const downloadMediaMessage = baileys.downloadMediaMessage;
    const buffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
    );
    const tmpOgg = path.join(os.tmpdir(), `wa_voice_in_${Date.now()}.ogg`);
    fs.writeFileSync(tmpOgg, buffer);
    try {
      const { stdout } = await execFileAsync('python3', [TRANSCRIBE_SCRIPT, tmpOgg], { timeout: 20000 });
      fs.unlinkSync(tmpOgg);
      return (stdout || '').trim();
    } catch (e) {
      if (fs.existsSync(tmpOgg)) fs.unlinkSync(tmpOgg);
      addLog(`[Voice Transcribe Error] ${e.message}`);
      return '';
    }
  } catch (err) {
    addLog(`[Voice Download Error] ${err.message}`);
    return '';
  }
}

function normalizeJid(to) {
  let jid = to.replace(/^whatsapp:/i, '').trim();
  if (!jid.includes('@s.whatsapp.net') && !jid.includes('@g.us') && !jid.includes('@lid')) {
    let digits = jid.replace(/[^0-9]/g, '');
    if (digits.startsWith('03') && digits.length === 11) {
      digits = '92' + digits.slice(1);
    }
    jid = digits + '@s.whatsapp.net';
  }
  return jid;
}

function getSockForSession(sessionKey = 'wa2') {
  const s = sessions[sessionKey];
  if (s && s.status === 'Connected' && s.sock) return s.sock;
  if (sessions.wa2.status === 'Connected' && sessions.wa2.sock) return sessions.wa2.sock;
  if (sessions.wa1.status === 'Connected' && sessions.wa1.sock) return sessions.wa1.sock;
  throw new Error(`WhatsApp session ${sessionKey} is not connected.`);
}

// Optional Official Meta WhatsApp Cloud API Sender (0% Ban Risk when WA_PROVIDER=cloud_api)
async function sendViaMetaCloudAPI(toDigits, textMessage) {
  const url = `https://graph.facebook.com/v21.0/${META_PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${META_WA_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toDigits,
      type: 'text',
      text: { body: textMessage }
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Meta Cloud API error ${res.status}: ${errTxt.slice(0, 150)}`);
  }
}

async function sendWhatsAppMessage(to, message, sessionKey = 'wa2') {
  const jid = normalizeJid(to);
  if (WA_PROVIDER === 'cloud_api' && META_WA_TOKEN && META_PHONE_NUMBER_ID) {
    const digits = jid.replace(/[^0-9]/g, '');
    await sendViaMetaCloudAPI(digits, message);
    addLog(`[Ali Ahmad (META CLOUD API) -> ${digits}] "${message.substring(0, 80).replace(/\n/g, ' ')}..."`);
    return;
  }
  const sock = getSockForSession(sessionKey);
  const sent = await sock.sendMessage(jid, { text: message });
  recordBotSentMessageId(sent);
  addLog(`[Ali Ahmad (${sessionKey.toUpperCase()}) -> ${jid.replace('@s.whatsapp.net', '')}] "${message.substring(0, 80).replace(/\n/g, ' ')}..."`);
}

// VOICE NOTES PERMANENTLY DISABLED (100% Pure Human Text Mode — Zero AI TTS/STT Mistakes!)
async function sendAliAhmadVoiceNote(to, textToSpeak, langMode = 'URDU_SCRIPT', sessionKey = 'wa2') {
  return sendWhatsAppMessage(to, textToSpeak, sessionKey);
}

async function sendWhatsAppMedia(to, mediaItem, caption, sessionKey = 'wa2') {
  const jid = normalizeJid(to);
  const sock = getSockForSession(sessionKey);
  const buffer = mediaItem.buffer || fs.readFileSync(mediaItem.path);
  let sent = null;
  if (mediaItem.type === 'image') {
    sent = await sock.sendMessage(jid, {
      image: buffer,
      caption: caption || mediaItem.name
    });
  } else {
    const mimeMap = {
      '.pdf': 'application/pdf',
      '.csv': 'text/csv',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.apk': 'application/vnd.android.package-archive'
    };
    sent = await sock.sendMessage(jid, {
      document: buffer,
      mimetype: mimeMap[mediaItem.ext] || 'application/octet-stream',
      fileName: mediaItem.name,
      caption: caption || mediaItem.name
    });
  }
  recordBotSentMessageId(sent);
  addLog(`[Ali Ahmad (${sessionKey.toUpperCase()}) Sent Media -> ${jid.replace('@s.whatsapp.net', '')}] 📎 ${mediaItem.name}`);
}

async function handleIncomingWhatsAppCall(sessionKey, callEvent) {
  // Never interfere with personal calls on 0325 unless that caller is explicitly marked as 'client'!
  if (sessionKey === 'wa1') {
    const callerStatus = personal0325Contacts[callEvent.from]?.mode;
    if (callerStatus !== 'client') return;
  }

  const callId = callEvent.id;
  const callerJid = callEvent.from;
  const status = callEvent.status;

  if (status !== 'offer' && status !== 'ringing') return;
  if (processedCallIds.has(callId)) return;
  processedCallIds.add(callId);

  const clientRecord = clientMemoryDB[callerJid] || {};
  const callerName = clientRecord.name || callerJid.replace('@s.whatsapp.net', '').replace('@lid', '');
  const honorific = guessHonorificFromName(callerName);

  addLog(`📞 [INCOMING CALL on ${sessionKey.toUpperCase()}] From ${callerName} (${callerJid}) — Asking CEO (0325-7938125) for permission...`);

  if (lastCallerPendingPermission?.timer) {
    clearTimeout(lastCallerPendingPermission.timer);
  }

  const autoTimer = setTimeout(async () => {
    if (lastCallerPendingPermission && lastCallerPendingPermission.callId === callId && !lastCallerPendingPermission.handled) {
      lastCallerPendingPermission.handled = true;
      addLog(`📞 [Call Auto-Assist] 25s passed without CEO manual pickup -> Ali Ahmad is now talking to ${callerName} via Voice Note!`);
      await engageCallerWithAliAhmadVoice(callerJid, callerName, honorific, sessionKey);
    }
  }, 25000);

  lastCallerPendingPermission = {
    callId,
    callerJid,
    callerName,
    honorific,
    sessionKey,
    timestamp: Date.now(),
    handled: false,
    timer: autoTimer
  };

  const permissionMsg =
    `📞 *INCOMING WHATSAPP CALL*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `👤 *Caller:* ${callerName} (${honorific.enHonorific})\n` +
    `📱 *Caller ID:* ${callerJid.replace('@s.whatsapp.net', '')}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `❓ *Boss, is client se main (Ali Ahmad) apni awaaz mein baat karoon ya aap khud call pick karenge?*\n` +
    `👉 Reply *"Call 1"* — Ali Ahmad Voice Note 🎤 mein baat kare.\n` +
    `👉 Reply *"Call 2"* — Aap khud baat karenge.`;

  try {
    await sendWhatsAppMessage(CEO_PERSONAL_NUMBER, permissionMsg, 'wa2');
  } catch (err) {
    addLog(`[Call Alert Error] ${err.message}`);
  }
}

async function engageCallerWithAliAhmadVoice(callerJid, callerName, honorific, sessionKey = 'wa2') {
  const clientRecord = clientMemoryDB[callerJid];
  const lastMsg = clientRecord?.messages?.slice(-1)?.[0]?.content || '';
  const langMode = lastMsg ? detectExactClientLanguage(lastMsg) : 'ROMAN_URDU';
  const titleEn = honorific.enHonorific;
  const textReply = langMode.startsWith('PURE_ENGLISH')
    ? `Assalam-o-Alaikum ${titleEn}, this is Ali Ahmad from Al-Bahr Horizon Travels & Consultants, Lahore. I just noticed your call — I'm currently assisting a client at the desk, please drop your question right here in text and I'll reply with complete details immediately!`
    : `Assalam-o-Alaikum ${titleEn}, main Ali Ahmad baat kar raha hoon Al-Bahr Horizon Travels Lahore se. Abhi aapki call aayi thi, main desk par busy tha — baraye meharbani apna sawal yahin text message mein likh dein, main foran aapko mukammal guide karta hoon!`;

  try {
    await sendWhatsAppMessage(callerJid, textReply, sessionKey);
  } catch (e) {
    addLog(`[Engage Caller Text Error] ${e.message}`);
  }
}

async function generateAliAhmadReply(clientJid, clientName, clientPhone, incomingText, isVoiceMessage = false) {
  let clientRecord = clientMemoryDB[clientJid];
  if (!clientRecord && clientPhone) {
    const existingKey = Object.keys(clientMemoryDB).find(k => clientMemoryDB[k].phone === clientPhone);
    if (existingKey) clientRecord = clientMemoryDB[existingKey];
  }
  if (!clientRecord) {
    clientRecord = {
      name: clientName || 'Valued Client',
      phone: clientPhone || clientJid,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      notes: '',
      messages: []
    };
    clientMemoryDB[clientJid] = clientRecord;
  }

  if (clientName && clientName !== 'Client' && clientName !== 'Valued Client') {
    clientRecord.name = clientName;
  }
  if (clientPhone && !clientPhone.includes('@lid')) {
    clientRecord.phone = clientPhone;
  }
  clientRecord.lastSeen = new Date().toISOString();

  const isOngoingChat = clientRecord.messages.length > 0;
  const honorific = guessHonorificFromName(clientRecord.name);
  const detectedLanguage = detectExactClientLanguage(incomingText);

  const isAskingForMedia = /\b(poster|posters|photo|photos|pic|picture|image|flyer|brochure|pdf|file|document|demand|package|packages|پوسٹر|فائل|تصویر|پیکج)\b/i.test(incomingText);
  let preMatchedMedia = isAskingForMedia ? findMediaByKeyword(incomingText) : null;

  const catalog = getAvailableMediaCatalog();
  const catalogSummary = catalog
    .slice(0, 35)
    .map(c => `- "${c.name}" (${c.type}, ${c.sizeKB}KB)`)
    .join('\n     ');

  const sanitizedIncoming = redactSensitivePII(incomingText);
  const userTurnLabel = isVoiceMessage
    ? `Client (${honorific.enHonorific}) [SENT A VOICE NOTE]: "${sanitizedIncoming}"`
    : `Client (${honorific.enHonorific}): ${sanitizedIncoming}`;

  clientRecord.messages.push({
    role: 'user',
    content: userTurnLabel
  });

  if (clientRecord.messages.length > 24) {
    clientRecord.messages = clientRecord.messages.slice(-24);
  }

  // Use ONLY top-tier fluent Urdu/English models (NEVER use openrouter/free because it routes to small 30B nano models that write broken gibberish Urdu!)
  const modelsToTry = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'baidu/ernie-5.5-flash-preview:free',
    'google/gemma-4-26b-a4b-it:free',
    'recursive/flint-v1.0:free'
  ];

  let rawReply = '';
  // Retrieve top 4 authentic Lahore human travel Q&A examples from our 335+ Training Bank + CEO-taught examples
  const matchedFaqExamples = findRelevantHumanExamples(incomingText, 4);
  // Pass anonymized client record to system prompt so external AI never receives real client full name or phone number
  const anonymizedClientRecord = { ...clientRecord, name: honorific.enHonorific, phone: '[PROTECTED]' };
  const systemPrompt = buildAliAhmadSystemPrompt(
    anonymizedClientRecord,
    honorific,
    detectedLanguage,
    isOngoingChat,
    isVoiceMessage,
    catalogSummary,
    matchedFaqExamples
  );
  const sanitizedHistory = clientRecord.messages.map(m => ({
    role: m.role,
    content: redactSensitivePII(m.content)
  }));

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://www.albahrtravels.com',
          'X-Title': 'Al-Bahr Horizon Travels AI Agent Ali Ahmad'
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            ...sanitizedHistory
          ],
          temperature: 0.65,
          max_tokens: 1400,
          reasoning: { exclude: true },
          provider: { data_collection: 'deny' }
        }),
        signal: AbortSignal.timeout(25000)
      });

      if (res.ok) {
        const textBody = await res.text();
        const data = JSON.parse(textBody.trim());
        const content = (data.choices?.[0]?.message?.content || '').trim();
        if (content && !content.startsWith("Here's a thinking process")) {
          rawReply = content;
          addLog(`[AI Ali Ahmad] Responded via ${data.model || model} (${honorific.enHonorific} | ${detectedLanguage.split(' ')[0]})`);
          break;
        }
      } else {
        await new Promise(r => setTimeout(r, 700));
      }
    } catch (err) {
      addLog(`[AI Ali Ahmad] Attempt ${i + 1} (${model}) error: ${err.message}`);
    }
  }

  let actionData = {
    summary: '',
    updatedClientNotes: clientRecord.notes,
    sendFile: ''
  };
  let cleanReply = rawReply;

  if (rawReply) {
    // Match even if the closing ]] was truncated by token limits!
    const match = rawReply.match(/\[\[(?:ALI_ACTION|LEAD_STATUS):([\s\S]*?)(?:\]\]|$)/);
    if (match) {
      cleanReply = rawReply.replace(match[0], '').trim();
      try {
        const jsonStr = match[1].trim().endsWith('}') ? match[1].trim() : match[1].trim() + '"}';
        const parsed = JSON.parse(jsonStr);
        actionData = { ...actionData, ...parsed };
      } catch (e) {
        const fileMatch = match[1].match(/"sendFile"\s*:\s*"([^"]+)"/);
        if (fileMatch) actionData.sendFile = fileMatch[1];
      }
    }

    // Clean any slashes, filenames, or weird non-Urdu/non-English characters from cleanReply
    cleanReply = cleanReply
      .replace(/\bAlBahr_[A-Za-z0-9_]+\.(png|pdf|jpg)\b/gi, '')
      .replace(/\(\s*\)/g, '')
      .trim();

    if (isOngoingChat && !/\b(salam|assalam|aoa|hello|hi|hey)\b|سلام/i.test(incomingText)) {
      cleanReply = cleanReply
        .replace(/^(wa\s*alaikum\s*assalam|walaikum\s*assalam|assalam[- ]o[- ]alaikum|hello|hi|hey|وعلیکم السلام|السلام علیکم)[^!\n.]*[!\n.]\s*/i, '')
        .replace(/^(i['’]?m|this is|main)\s+\*?ali ahmad\*?\s+from\s+\*?al-bahr[^.\n]*[.\n]\s*/i, '')
        .trim();
    }
  } else {
    cleanReply = generateContextAwareIntelligentReply(
      clientRecord,
      honorific,
      detectedLanguage,
      isOngoingChat,
      incomingText,
      preMatchedMedia
    );
    if (preMatchedMedia) actionData.sendFile = preMatchedMedia.name;
  }

  if (actionData.updatedClientNotes) {
    clientRecord.notes = actionData.updatedClientNotes;
  } else {
    clientRecord.notes = `${clientRecord.notes ? clientRecord.notes + ' | ' : ''}${incomingText.substring(0, 120)}`.slice(-600);
  }
  clientRecord.messages.push({ role: 'assistant', content: cleanReply });
  saveClientMemory();

  let mediaToSend = null;
  if (isAskingForMedia) {
    mediaToSend = await findOrGenerateTravelMedia(incomingText);
  } else if (actionData.sendFile) {
    mediaToSend = await findOrGenerateTravelMedia(actionData.sendFile);
  }

  return {
    replyText: cleanReply,
    leadStatus: actionData,
    mediaToSend,
    honorific: honorific.enHonorific,
    detectedLanguage: detectedLanguage.split(' ')[0],
    historyCount: clientRecord.messages.length,
    savedNotes: clientRecord.notes
  };
}

// Anti-Ban Human Simulation Helper: Realistic delay + Read Receipt + Typing/Recording Presence
async function simulateHumanPresenceBeforeReply(sock, jid, msgKey, isVoice = false, textLength = 60) {
  if (!sock) return;
  try {
    // 1. Wait 1.2 - 2.2 seconds before marking message as read (just like a real person picking up their phone)
    const readDelay = 1200 + Math.floor(Math.random() * 1000);
    await new Promise(r => setTimeout(r, readDelay));
    if (msgKey) {
      await sock.readMessages([msgKey]).catch(() => {});
    }
    // 2. Always show natural 'composing' (typing) presence — Voice Note recording is permanently disabled!
    await sock.sendPresenceUpdate('composing', jid).catch(() => {});
    const typeDelay = Math.min(4500, Math.max(2000, textLength * 18 + Math.floor(Math.random() * 1200)));
    await new Promise(r => setTimeout(r, typeDelay));
    await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  } catch (e) {}
}

// Helper to run full Ali Ahmad AI Reply + Voice/Media + 7PM Lead Queue on a specific session ('wa1' or 'wa2')
async function processClientMessageWithAliAhmad(sessionKey, replyJid, pushName, realPhone, text, isVoiceMessage, msgKey = null, isDocumentUpload = false) {
  const sock = sessions[sessionKey]?.sock;

  // Ensure client record exists before scoring & document tracking
  if (!clientMemoryDB[replyJid]) {
    clientMemoryDB[replyJid] = {
      name: pushName || 'Valued Client',
      phone: realPhone || replyJid,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      notes: '',
      leadScore: 'COLD',
      serviceTopic: 'Travel & Visa Inquiry',
      docs: { passport: false, cnic: false, photo: false, uploadsCount: 0 },
      messages: []
    };
  }

  const rec = clientMemoryDB[replyJid];
  rec.lastClientActivityMs = Date.now();
  rec.followUpSent = false;
  rec.leadScore = computeLeadTemperature(text, rec, isDocumentUpload);
  rec.serviceTopic = detectServiceTopic(text, rec.serviceTopic);
  const docChecklist = updateDocumentChecklist(rec, text, isDocumentUpload);
  saveClientMemory();

  // If client uploaded a Passport / CNIC / Visa image or PDF document, immediately notify CEO on 0325-7938125 with checklist!
  if (isDocumentUpload) {
    const cleanPhone = (realPhone || replyJid).replace(/[^0-9]/g, '');
    const phoneDisplay = cleanPhone.startsWith('92') ? `+${cleanPhone} (https://wa.me/${cleanPhone})` : (realPhone || replyJid);
    const docAlert =
      `📄 *CLIENT DOCUMENT / PASSPORT RECEIVED (AL-BAHR TRAVELS)*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 *Client:* ${pushName} (🔥 HOT LEAD)\n` +
      `📱 *Contact:* ${phoneDisplay}\n` +
      `🎯 *Service:* ${rec.serviceTopic}\n` +
      `✅ *Checklist:* ${docChecklist.summary}\n` +
      `💬 *Note:* "${text.substring(0, 120)}"\n` +
      `━━━━━━━━━━━━━━━━━━`;
    sendWhatsAppMessage(CEO_PERSONAL_NUMBER, docAlert, 'wa2').catch(() => {});
    addLog(`📄 [Document Alert -> 0325] ${pushName} uploaded a document! (${docChecklist.summary})`);
  }

  const { replyText, leadStatus, mediaToSend, detectedLanguage } = await generateAliAhmadReply(
    replyJid,
    pushName,
    realPhone,
    text,
    isVoiceMessage
  );

  // Anti-Ban Shield: Always simulate realistic human read + typing delay before sending (Text-Only Mode — Voice Permanently Disabled!)
  await simulateHumanPresenceBeforeReply(sock, replyJid, msgKey, false, replyText.length);
  await sendWhatsAppMessage(replyJid, replyText, sessionKey);

  const explicitlyAskedForFile = /\b(poster|posters|photo|pic|image|flyer|brochure|pdf|file|document|bhejo|bhej|send|dikhao)\b|پوسٹر|فائل|تصویر بھیج|پی ڈی ایف/i.test(text);
  if (mediaToSend && explicitlyAskedForFile) {
    await sendWhatsAppMedia(
      replyJid,
      mediaToSend,
      `✈️ *AL-BAHR HORIZON TRAVELS & CONSULTANTS*\n📄 ${mediaToSend.name}\n🌐 www.albahrtravels.com | 📱 0343-4762264`,
      sessionKey
    );
  }

  // INSTANT CEO ALERT ONLY FOR URGENT FLIGHT / TICKET / BOOKING QUERIES!
  const isUrgentFlightOrBooking = /\b(flight|flights|ticket|tickets|ticketing|airfare|seat book|hotel book|urgent booking|confirm booking|book kar|book kr)\b|فلائٹ|ٹکٹ|ایئر ٹکٹ|بکنگ کروا|سیٹ بک/i.test(text);
  if (isUrgentFlightOrBooking) {
    const cleanPhone = (realPhone || replyJid).replace(/[^0-9]/g, '');
    const phoneDisplay = cleanPhone.startsWith('92') ? `+${cleanPhone} (https://wa.me/${cleanPhone})` : (realPhone || replyJid);
    const urgentAlert =
      `✈️ *URGENT FLIGHT / BOOKING ALERT (AL-BAHR TRAVELS)*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 *Client:* ${pushName}\n` +
      `📱 *Contact:* ${phoneDisplay}\n` +
      `💬 *Flight/Booking Request:* "${text}"\n` +
      `🧑‍💼 *Ali Ahmad Replied:* "${replyText.substring(0, 150)}..."\n` +
      `━━━━━━━━━━━━━━━━━━`;
    try {
      await sendWhatsAppMessage(CEO_PERSONAL_NUMBER, urgentAlert, 'wa2');
      addLog(`✈️ [Urgent Flight/Booking Alert -> 0325] Sent instant notification for ${pushName}`);
    } catch (e) {}
  }

  // All normal conversations are queued quietly for the 7:00 PM Daily Consolidated Report
  queueClientForDaily7PMReport(
    replyJid,
    pushName,
    realPhone || replyJid,
    isVoiceMessage ? `🎤 [Voice Note]: ${text}` : text,
    replyText,
    leadStatus,
    explicitlyAskedForFile ? mediaToSend?.name : null
  );
}

// Activate 'personal' or 'client' mode on 0325-7938125 for a contact
async function setPersonal0325ContactMode(targetJid, mode) {
  let entry = personal0325Contacts[targetJid];
  if (!entry) {
    entry = {
      jid: targetJid,
      name: targetJid.replace('@s.whatsapp.net', '').replace('@lid', ''),
      phone: targetJid.replace('@s.whatsapp.net', ''),
      mode,
      lastMessage: '',
      lastIsVoice: false,
      updatedAt: new Date().toLocaleTimeString(),
      promptedBoss: true
    };
    personal0325Contacts[targetJid] = entry;
  } else {
    entry.mode = mode;
    entry.updatedAt = new Date().toLocaleTimeString();
  }
  savePersonal0325Contacts();

  if (mode === 'personal') {
    addLog(`🔵 [0325 Gatekeeper] Marked ${entry.name} (${targetJid}) as PERSONAL. Ali Ahmad will stay 100% SILENT so you can chat normally.`);
    return { status: 'personal', entry };
  }

  if (mode === 'client') {
    addLog(`🟢 [0325 -> 0343 Lead Handover] Marked ${entry.name} (${targetJid}) as CLIENT! Copying number & initiating chat from Official Company Number 0343-4762264 (0325 stays 100% clean)...`);

    // Resolve destination JID for 0343-4762264 (wa2) using real phone number if available, else targetJid
    let destJid = targetJid;
    if (entry.phone && /^[0-9]{10,15}$/.test(entry.phone.replace(/[^0-9]/g, ''))) {
      let digits = entry.phone.replace(/[^0-9]/g, '');
      if (digits.startsWith('03') && digits.length === 11) {
        digits = '92' + digits.slice(1);
      }
      destJid = digits + '@s.whatsapp.net';
    }

    const honorific = guessHonorificFromName(entry.name);
    const incomingQuery = (entry.lastMessage || '').trim();
    const detectedLang = detectExactClientLanguage(incomingQuery);

    // Seed the client's memory on 0343-4762264 with the context that they first contacted CEO Sir Mubashir Ali's personal number (0325-7938125)
    let clientRec = clientMemoryDB[destJid] || clientMemoryDB[targetJid];
    if (!clientRec) {
      clientRec = {
        name: entry.name || 'Valued Client',
        phone: entry.phone || destJid,
        firstSeen: new Date().toISOString(),
        lastSeen: new Date().toISOString(),
        notes: `Referred from CEO Sir Mubashir Ali's personal number (0325-7938125). Initial query: "${incomingQuery}"`,
        messages: []
      };
      clientMemoryDB[destJid] = clientRec;
      clientMemoryDB[targetJid] = clientRec;
      saveClientMemory();
    }

    // Craft the first VIP Handover + Guidance message from Company Number 0343-4762264
    const handoverPrompt = incomingQuery
      ? `[SYSTEM NOTE: This client (${entry.name}) just messaged our CEO Sir Mubashir Ali's personal WhatsApp (0325-7938125) saying: "${incomingQuery}". Sir Mubashir Ali forwarded their number to you (Ali Ahmad) to contact them from our Official Company Number (0343-4762264). Start by politely introducing yourself as Ali Ahmad from Al-Bahr Horizon Travels & Consultants Lahore, mention that CEO Sir Mubashir Ali just shared their inquiry with you for VIP priority assistance, and immediately answer/guide them regarding "${incomingQuery}"!] Client's message: ${incomingQuery}`
      : `Assalam-o-Alaikum`;

    await processClientMessageWithAliAhmad(
      'wa2', // <-- ALWAYS SEND FROM OFFICIAL COMPANY NUMBER 0343-4762264!
      destJid,
      entry.name,
      entry.phone,
      handoverPrompt,
      Boolean(entry.lastIsVoice)
    );

    return { status: 'client', handedOverTo: '0343-4762264', destJid, entry };
  }
}

// Baileys v7 Retry Counter Cache + Automatic Bad MAC Signal Session Self-Healer
// Fixes "Error: Bad MAC / Failed to decrypt message" permanently without ever requiring a QR re-scan!
function createSimpleRetryCache() {
  const store = new Map();
  return {
    get: (key) => store.get(key),
    set: (key, val) => {
      store.set(key, val);
      if (store.size > 2000) {
        const oldest = store.keys().next().value;
        if (oldest) store.delete(oldest);
      }
    },
    del: (key) => store.delete(key),
    flushAll: () => store.clear()
  };
}
const msgRetryCounterCache = createSimpleRetryCache();
const badMacHealedTimestamps = new Map();

function healCorruptedSignalSession(authDir, jidOrId) {
  if (!authDir || !jidOrId || !fs.existsSync(authDir)) return false;
  const rawId = String(jidOrId).split('@')[0].split(':')[0].split('.')[0].replace(/[^0-9_]/g, '');
  if (!rawId || rawId.length < 5) return false;
  const lastHealed = badMacHealedTimestamps.get(rawId) || 0;
  if (Date.now() - lastHealed < 60000) return false; // Avoid thrashing more than once per minute
  try {
    const files = fs.readdirSync(authDir);
    let deleted = 0;
    for (const f of files) {
      // ONLY remove stale session-*.json ratchet files — NEVER touch creds.json or pre-key files!
      if (f.startsWith(`session-${rawId}`) && f.endsWith('.json')) {
        fs.unlinkSync(path.join(authDir, f));
        deleted++;
      }
    }
    if (deleted > 0) {
      badMacHealedTimestamps.set(rawId, Date.now());
      addLog(`🔧 [Bad MAC Auto-Healer] Removed ${deleted} stale Signal ratchet file(s) for ${rawId} — fresh E2E key will auto-negotiate!`);
      return true;
    }
  } catch (e) {}
  return false;
}

// Intercept libsignal "Bad MAC" stderr warnings to auto-heal the exact corrupted session-*.json immediately
let badMacBurstCount = 0;
let lastBadMacBurstReset = Date.now();
const origConsoleError = console.error.bind(console);
console.error = (...args) => {
  const txt = args.map(a => (a instanceof Error ? a.message : String(a))).join(' ');
  if (txt.includes('Bad MAC') || txt.includes('Failed to decrypt message')) {
    if (Date.now() - lastBadMacBurstReset > 60000) {
      badMacBurstCount = 0;
      lastBadMacBurstReset = Date.now();
    }
    badMacBurstCount++;
    const idMatch = txt.match(/(\d{8,20})[_.]\d/);
    if (idMatch) {
      healCorruptedSignalSession(sessions.wa2.authDir, idMatch[1]);
    } else if (badMacBurstCount === 5) {
      // If generic Bad MAC burst happens without JID in stderr, purge stale session-*.json (creds.json stays 100% intact!)
      try {
        const authDir = sessions.wa2.authDir;
        if (fs.existsSync(authDir)) {
          let removed = 0;
          for (const f of fs.readdirSync(authDir)) {
            if (f.startsWith('session-') && f.endsWith('.json')) {
              fs.unlinkSync(path.join(authDir, f));
              removed++;
            }
          }
          if (removed > 0) {
            addLog(`🔧 [Bad MAC Burst Auto-Healer] Purged ${removed} stale session-*.json ratchet files (creds.json intact — no QR needed).`);
          }
        }
      } catch (e) {}
    }
  }
  origConsoleError(...args);
};

async function startSession(sessionKey) {
  const session = sessions[sessionKey];
  try {
    const baileys = await import('@whiskeysockets/baileys');
    const makeWASocket = baileys.default?.default || baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
    const { state, saveCreds } = await useMultiFileAuthState(session.authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] }));

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: [`Al-Bahr Travels (${sessionKey.toUpperCase()})`, 'Chrome', '1.0.0'],
      msgRetryCounterCache,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      getMessage: async () => undefined
    });

    session.sock = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        session.qr = await QRCode.toDataURL(qr);
        session.status = 'Waiting for QR Scan';
        addLog(`[${sessionKey.toUpperCase()}] New QR Code ready to scan.`);
      }
      if (connection === 'close') {
        session.qr = null;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        // If statusCode === 440 (Connection Replaced by Cloud Server or Laptop), do NOT fight in an infinite loop!
        if (statusCode === 440) {
          conflictCount[sessionKey] = (conflictCount[sessionKey] || 0) + 1;
          const isCloudEnv = Boolean(process.env.GITHUB_ACTIONS || process.env.RENDER || process.env.VERCEL);
          if (!isCloudEnv && conflictCount[sessionKey] >= 1) {
            // We are on the local laptop and the Cloud Server is actively running! Switch local display to "Active on 24/7 Cloud Server" instead of fighting the cloud!
            session.status = 'Connected (Active on 24/7 Cloud Server ☁️)';
            addLog(`☁️ [${sessionKey.toUpperCase()}] Cloud Server is actively handling this WhatsApp number 24/7! Local laptop entered Standby Monitoring Mode (no conflict).`);
            return;
          }
          // If on Cloud and local laptop briefly took over, wait 45 seconds before re-claiming so there is no rapid 440 loop
          session.status = 'Standby (Reclaiming in 45s)';
          addLog(`[${sessionKey.toUpperCase()}] Session active elsewhere (code 440). Waiting 45s before reconnecting...`);
          setTimeout(() => startSession(sessionKey), 45000);
          return;
        }

        session.status = 'Disconnected';
        addLog(`[${sessionKey.toUpperCase()}] Disconnected (code: ${statusCode}). Reconnecting: ${shouldReconnect}`);
        if (shouldReconnect) {
          setTimeout(() => startSession(sessionKey), 3000);
        }
      } else if (connection === 'open') {
        conflictCount[sessionKey] = 0;
        session.qr = null;
        session.status = 'Connected';
        session.user = sock.user;
        addLog(`[${sessionKey.toUpperCase()}] Connected as ${sock.user?.name || 'Al-Bahr Travels'} (${sock.user?.id || ''})`);
      }
    });

    sock.ev.on('call', async (calls) => {
      for (const callEvent of calls) {
        await handleIncomingWhatsAppCall(sessionKey, callEvent);
      }
    });

    sock.ev.on('messages.upsert', async (m) => {
      if (m.type !== 'notify' && m.type !== 'append') return;
      for (const msg of m.messages) {
       try {
        const remoteJid = msg.key?.remoteJid || '';
        const senderPn = msg.key?.senderPn || msg.key?.participantPn || '';

        // Detect Baileys CIPHERTEXT / Bad MAC decryption stub (messageStubType === 2) and auto-heal immediately!
        if (!msg.message) {
          if (msg.messageStubType === 2 && remoteJid && !remoteJid.endsWith('@g.us') && remoteJid !== 'status@broadcast') {
            addLog(`⚠️ [Ciphertext / Bad MAC Stub] Failed to decrypt message from ${senderPn || remoteJid} — auto-healing Signal session!`);
            healCorruptedSignalSession(session.authDir, remoteJid);
            if (senderPn) healCorruptedSignalSession(session.authDir, senderPn);
          }
          continue;
        }

        const msgTime = Number(msg.messageTimestamp || 0);
        if (msgTime && Math.abs(Date.now() / 1000 - msgTime) > 300) continue;

        if (
          remoteJid === 'status@broadcast' ||
          remoteJid.endsWith('@g.us') ||
          remoteJid.endsWith('@newsletter') ||
          remoteJid.endsWith('@broadcast')
        ) {
          continue;
        }

        const replyJid = senderPn || remoteJid;
        const realPhone = (senderPn || (remoteJid.endsWith('@s.whatsapp.net') ? remoteJid : ''))
          .replace('@s.whatsapp.net', '')
          .replace(/[^0-9]/g, '');

        // AUTO HUMAN-TAKEOVER SHIELD: If CEO/staff manually replies from 0343-4762264 phone to a client,
        // automatically pause Ali Ahmad for that client for 2 hours so AI never interrupts manual deal-closing!
        if (msg.key.fromMe) {
          if (
            sessionKey === 'wa2' &&
            msg.key.id &&
            !botSentMessageIds.has(msg.key.id) &&
            !realPhone.endsWith('3257938125') &&
            !remoteJid.includes('156259768643587')
          ) {
            const targetKey = replyJid;
            if (!clientMemoryDB[targetKey]) {
              clientMemoryDB[targetKey] = {
                name: 'Client',
                phone: realPhone || targetKey,
                firstSeen: new Date().toISOString(),
                lastSeen: new Date().toISOString(),
                notes: '',
                messages: []
              };
            }
            clientMemoryDB[targetKey].pausedUntil = Date.now() + 2 * 60 * 60 * 1000;
            saveClientMemory();
            addLog(`⏸️ [Auto Human-Takeover] Manual reply detected on 0343 -> Ali Ahmad paused 2h for ${clientMemoryDB[targetKey].name || targetKey}`);
          }
          continue;
        }
        const pushName = msg.pushName || 'Client';

        // Unwrap ephemeral / viewOnce / documentWithCaption / editedMessage wrappers so NO client message format is missed!
        const unwrappedMsg =
          msg.message.ephemeralMessage?.message ||
          msg.message.viewOnceMessage?.message ||
          msg.message.viewOnceMessageV2?.message ||
          msg.message.documentWithCaptionMessage?.message ||
          msg.message.editedMessage?.message?.protocolMessage?.editedMessage ||
          msg.message;

        // Never cross-trigger between our own two numbers (0325 <-> 0343) when sending system alerts
        const rawTextCheck =
          unwrappedMsg.conversation ||
          unwrappedMsg.extendedTextMessage?.text ||
          unwrappedMsg.buttonsResponseMessage?.selectedDisplayText ||
          unwrappedMsg.listResponseMessage?.title ||
          unwrappedMsg.templateButtonReplyMessage?.selectedDisplayText ||
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          '';

        if (
          rawTextCheck.includes('📋 *DAILY 7:00 PM') ||
          rawTextCheck.includes('📞 *INCOMING WHATSAPP CALL') ||
          rawTextCheck.includes('🔔 *PERSONAL NUMBER (0325) NEW MESSAGE') ||
          rawTextCheck.includes('✅ *Boss!*') ||
          rawTextCheck.includes('🔵 *Personal Mode Active*')
        ) {
          continue;
        }

        const audioMsg = unwrappedMsg.audioMessage || msg.message.audioMessage;
        const imageMsg = unwrappedMsg.imageMessage || msg.message.imageMessage;
        const docMsg = unwrappedMsg.documentMessage || msg.message.documentMessage;
        let isVoiceMessage = false;
        let isDocumentOrPhotoUpload = false;
        let text = rawTextCheck || imageMsg?.caption || docMsg?.caption || '';

        // If client sent a Photo (Passport / CNIC / Visa / Receipt) or PDF Document without caption, handle it intelligently!
        if ((imageMsg || docMsg) && !text.trim()) {
          isDocumentOrPhotoUpload = true;
          const docLabel = docMsg?.fileName || 'Passport / CNIC / Visa Photo';
          text = `[Client uploaded an official document/photo (${docLabel}). Thank them warmly as Sir/Madam, confirm that their document/photo has been safely received and attached to their priority visa file at Al-Bahr Horizon Travels Lahore, and let them know our senior processing desk is reviewing it right now!]`;
        } else if (imageMsg || docMsg) {
          isDocumentOrPhotoUpload = true;
        }

        // =========================================================================
        // CASE A: MESSAGE RECEIVED ON WA2 (0343-4762264 — OFFICIAL BUSINESS NUMBER)
        // =========================================================================
        if (sessionKey === 'wa2') {
          // 1. Check if CEO (0325-7938125) sent a command to 0343-4762264 (e.g. leads, report, status, call link, 1/2, or Call 1/2)
          const isFromCEO = realPhone.endsWith('3257938125') || remoteJid.includes('156259768643587');
          const cmd = text.trim().toLowerCase();

          if (isFromCEO && (cmd === 'leads' || cmd === 'report' || cmd === 'lead' || cmd === 'لیڈز' || cmd === 'رپورٹ')) {
            await sendDaily7PMLeadDigestToCEO(true);
            continue;
          }

          if (isFromCEO && (cmd === 'status' || cmd === 'سٹیٹس' || cmd === 'call link' || cmd === 'link')) {
            const callUrl = `${getLiveCallBaseUrl()}/call`;
            const pausedCount = Object.values(clientMemoryDB).filter(c => c.pausedUntil && c.pausedUntil > Date.now()).length;
            const hotCount = Object.values(clientMemoryDB).filter(c => c.leadScore === 'HOT').length;
            const statusReport =
              `🟢 *AL-BAHR TRAVELS — PRO 24/7 ZERO-LEAK AI STATUS*\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `🧑‍💼 *AI Agent:* Ali Ahmad (Online & Active 24/7)\n` +
              `📱 *Business Line (0343):* ${sessions.wa2.status} (${WA_PROVIDER.toUpperCase()})\n` +
              `🔒 *Personal Number (0325):* 100% Isolated (Zero Cloud Access)\n` +
              `🛡️ *Shields:* n8n Off | PII Redacted | Auto Human-Takeover ON\n` +
              `🔥 *Hot Leads:* ${hotCount} | 🧠 *Total Clients:* ${Object.keys(clientMemoryDB).length}\n` +
              `⏸️ *Paused (Human Takeover):* ${pausedCount} | 💲 *Live Rates:* ${liveRatesDB.length}\n` +
              `📋 *Queued for 7:00 PM Report:* ${dailyPendingLeads.size}\n` +
              `📞 *Live Voice Call Desk:* ${callUrl}\n` +
              `━━━━━━━━━━━━━━━━━━\n` +
              `💡 *Boss Commands (0325 -> 0343):*\n` +
              `• *leads* — Sorted Hot/Warm lead report\n` +
              `• *crm* — Download full Excel/CSV CRM file\n` +
              `• *rates* / *update rate <text>* / *clear rates*\n` +
              `• *pause 03001234567* / *resume 03001234567* / *paused*\n` +
              `• *teach: sawal => asli jawab* — Train Ali Ahmad live! (${builtInFaqBank.length + customTaughtFaq.length} Q&As loaded)\n` +
              `• *client 03001234567 Name* — Contact VIP client from 0343`;
            await sendWhatsAppMessage(replyJid, statusReport, 'wa2');
            continue;
          }

          // Boss Command: Live Humanization Training ("teach: <question> => <human answer>" & "taught")
          if (isFromCEO && (cmd === 'taught' || cmd === 'training' || cmd === 'faq')) {
            const recentCustom = customTaughtFaq.slice(0, 6).map((x, i) => `${i + 1}. *Q:* ${x.q}\n   *A:* ${x.roman}`).join('\n');
            await sendWhatsAppMessage(
              replyJid,
              `🧠 *ALI AHMAD HUMAN TRAINING BRAIN*\n━━━━━━━━━━━━━━━━━━\n📚 *Built-in Pakistani Travel Q&As:* ${builtInFaqBank.length}\n🎓 *CEO Custom Taught Q&As:* ${customTaughtFaq.length}\n${recentCustom ? `\n*Latest Taught:*\n${recentCustom}\n` : ''}━━━━━━━━━━━━━━━━━━\n💡 Naya human jawab sikhane ke liye likhein:\n*teach: azad visa kitne ka hai => Bhai azad visa nahi hota, hum 100% legal company work visa aur Iqama karwate hain!*`,
              'wa2'
            );
            continue;
          }

          const teachMatch = isFromCEO && text.trim().match(/^teach[:\s]+(.+?)\s*(?:=>|->|=)\s*([\s\S]+)$/i);
          if (teachMatch) {
            const qPart = teachMatch[1].trim();
            const aPart = teachMatch[2].trim();
            if (qPart.length < 5 || aPart.length < 15) {
              await sendWhatsAppMessage(replyJid, `⚠️ *Boss!* Question kam az kam 5 letters aur Answer kam az kam 15 letters ka likhein taake koi meaningless entry save na ho.`, 'wa2');
              continue;
            }
            const qNorm = qPart.toLowerCase().replace(/\s+/g, ' ');
            const dupIdx = customTaughtFaq.findIndex(x => String(x.q || '').toLowerCase().replace(/\s+/g, ' ') === qNorm);
            const newEntry = {
              id: dupIdx >= 0 ? customTaughtFaq[dupIdx].id : `CEO_${Date.now()}`,
              category: 'ceo_taught',
              keywords: qNorm,
              q: qPart,
              roman: aPart,
              ur: aPart,
              en: aPart,
              taughtAt: new Date().toLocaleDateString('en-PK')
            };
            if (dupIdx >= 0) {
              customTaughtFaq[dupIdx] = newEntry; // Update in place — ZERO duplicates!
            } else {
              customTaughtFaq.unshift(newEntry);
            }
            saveCustomTaughtFaq();
            await sendWhatsAppMessage(
              replyJid,
              `🎓 *ALI AHMAD ${dupIdx >= 0 ? 'UPDATED' : 'TRAINED'}!* (Total Knowledge: ${builtInFaqBank.length + customTaughtFaq.length} Zero-Duplicate Q&As)\n━━━━━━━━━━━━━━━━━━\n❓ *Question:* ${qPart}\n💬 *Learned Human Reply:* ${aPart}\n━━━━━━━━━━━━━━━━━━\n✅ Ab jab bhi koi client aisa sawal pooche ga, Ali Ahmad bilkul isi human andaaz mein jawab dega!`,
              'wa2'
            );
            continue;
          }

          // Boss Command: "crm" / "export" -> Send ready-to-open Excel/Google Sheets CSV file directly on WhatsApp!
          if (isFromCEO && (cmd === 'crm' || cmd === 'export' || cmd === 'sheet' || cmd === 'excel')) {
            const csvBuf = buildClientsCsvBuffer();
            const fileName = `AlBahr_Client_CRM_${new Date().toISOString().slice(0, 10)}.csv`;
            await sendWhatsAppMedia(
              replyJid,
              { buffer: csvBuf, type: 'document', ext: '.csv', name: fileName },
              `📊 *AL-BAHR TRAVELS — CLIENT CRM EXPORT*\nTotal Clients: ${Object.keys(clientMemoryDB).length} (Sorted: 🔥 HOT -> 🟡 WARM -> ⚪ COLD)\nAap isay Excel ya apni private Google Sheet mein 1-click import kar sakte hain!`,
              'wa2'
            );
            continue;
          }

          // Boss Command: Live Rates Manager ("rates", "update rate ...", "update umrah ...", "clear rates")
          if (isFromCEO && (cmd === 'rates' || cmd === 'rate' || cmd === 'ریٹ' || cmd === 'ریٹس')) {
            const listTxt = liveRatesDB.length > 0
              ? liveRatesDB.map((r, i) => `*${i + 1}. [${r.category}]* ${r.text} _(${r.updatedAt})_`).join('\n')
              : 'Abhi koi custom live rate override set nahi hai (default official Al-Bahr rates active hain).';
            await sendWhatsAppMessage(
              replyJid,
              `💲 *AL-BAHR LIVE RATES MANAGER*\n━━━━━━━━━━━━━━━━━━\n${listTxt}\n━━━━━━━━━━━━━━━━━━\n💡 Naya rate lagane ke liye likhein:\n*update rate December Umrah 20 Days Sharing 275,000*\nYa clear karne ke liye: *clear rates*`,
              'wa2'
            );
            continue;
          }

          const updateRateMatch = isFromCEO && text.trim().match(/^update\s+(rate|rates|umrah|visa|ticket|flight|package)[:\s-]+(.+)$/i);
          if (updateRateMatch) {
            const category = updateRateMatch[1].toUpperCase();
            const rateText = updateRateMatch[2].trim();
            liveRatesDB.unshift({
              category,
              text: rateText,
              updatedAt: new Date().toLocaleDateString('en-PK')
            });
            if (liveRatesDB.length > 15) liveRatesDB = liveRatesDB.slice(0, 15);
            saveLiveRates();
            await sendWhatsAppMessage(
              replyJid,
              `✅ *LIVE RATE UPDATED!*\n📌 *[${category}]:* ${rateText}\n\nAli Ahmad ab foran sab clients ko yeh naya rate bataye ga aur yeh AES-256 encrypted backup mein save ho gaya hai!`,
              'wa2'
            );
            continue;
          }

          if (isFromCEO && (cmd === 'clear rates' || cmd === 'reset rates')) {
            liveRatesDB = [];
            saveLiveRates();
            await sendWhatsAppMessage(replyJid, `🧹 *Live Rates Cleared!* Ali Ahmad ab default official Al-Bahr packages quote karega.`, 'wa2');
            continue;
          }

          // Boss Command: Manual Pause / Resume / List Paused ("pause 0300...", "resume 0300...", "paused")
          if (isFromCEO && cmd === 'paused') {
            const pausedList = Object.entries(clientMemoryDB)
              .filter(([, rec]) => rec.pausedUntil && rec.pausedUntil > Date.now())
              .map(([jid, rec], idx) => {
                const minsLeft = Math.max(1, Math.round((rec.pausedUntil - Date.now()) / 60000));
                return `${idx + 1}. *${rec.name}* (${String(rec.phone || jid).replace('@s.whatsapp.net', '')}) — ${minsLeft} min left`;
              });
            await sendWhatsAppMessage(
              replyJid,
              pausedList.length > 0
                ? `⏸️ *PAUSED CLIENTS (HUMAN TAKEOVER ACTIVE):*\n${pausedList.join('\n')}\n\n👉 AI dubara on karne ke liye likhein: *resume 03001234567*`
                : `🟢 *Koi client paused nahi hai* — Ali Ahmad sab clients par active hai!`,
              'wa2'
            );
            continue;
          }

          const pauseMatch = isFromCEO && text.trim().match(/^(pause|resume)\s+([\+\d\s\-]{10,18})$/i);
          if (pauseMatch) {
            const action = pauseMatch[1].toLowerCase();
            let digits = pauseMatch[2].replace(/[^0-9]/g, '');
            if (digits.startsWith('03') && digits.length === 11) digits = '92' + digits.slice(1);
            const targetJid = `${digits}@s.whatsapp.net`;
            const existingKey = Object.keys(clientMemoryDB).find(k => k === targetJid || String(clientMemoryDB[k]?.phone || '').replace(/[^0-9]/g, '').endsWith(digits.slice(-10))) || targetJid;
            if (!clientMemoryDB[existingKey]) {
              clientMemoryDB[existingKey] = { name: digits, phone: digits, firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(), notes: '', messages: [] };
            }
            if (action === 'pause') {
              clientMemoryDB[existingKey].pausedUntil = Date.now() + 24 * 60 * 60 * 1000; // 24 hours manual pause
              saveClientMemory();
              await sendWhatsAppMessage(replyJid, `⏸️ *AI PAUSED (24 Hours):* Ali Ahmad ab *+${digits}* ko koi auto-reply nahi karega. Aap khud baat kar lein! (Resume ke liye likhein: *resume ${digits}*)`, 'wa2');
            } else {
              clientMemoryDB[existingKey].pausedUntil = 0;
              saveClientMemory();
              await sendWhatsAppMessage(replyJid, `▶️ *AI RESUMED:* Ali Ahmad ab *+${digits}* par dubara active ho gaya hai!`, 'wa2');
            }
            continue;
          }

          // Boss command: "client 03001234567 [Name]" (also accepts dashes/spaces like 0300-1234567 or +92 300 1234567)
          const clientHandoverMatch = isFromCEO && text.trim().match(/^(?:client|2)\s+((?:\+?92|0)[\s\-]?3\d{2}[\s\-]?\d{7})(?:\s+(.+))?$/i);
          if (clientHandoverMatch) {
            let digits = clientHandoverMatch[1].replace(/[^0-9]/g, '');
            if (digits.startsWith('03') && digits.length === 11) digits = '92' + digits.slice(1);
            const destJid = `${digits}@s.whatsapp.net`;
            const targetName = (clientHandoverMatch[2] || 'Valued Client').trim();
            await processClientMessageWithAliAhmad(
              'wa2',
              destJid,
              targetName,
              digits,
              `[SYSTEM NOTE: CEO Sir Mubashir Ali just referred this client (${targetName}) to you. Politely introduce yourself as Ali Ahmad from Al-Bahr Horizon Travels & Consultants Lahore on our official business line 0343-4762264 and ask how you may guide them regarding Umrah, Work Visa, or Visit Visa!]`,
              false
            );
            await sendWhatsAppMessage(
              replyJid,
              `🟢 *VIP Client Contacted from 0343-4762264:*\n✅ Boss! *${targetName}* (+${digits}) ko hamaray Official Business Number (*0343-4762264*) se Ali Ahmad ne message bhej diya hai.`,
              'wa2'
            );
            continue;
          }

          if (
            isFromCEO &&
            lastCallerPendingPermission &&
            !lastCallerPendingPermission.handled &&
            Date.now() - lastCallerPendingPermission.timestamp < 180000 &&
            (cmd === 'call 1' || cmd === 'call 2')
          ) {
            lastCallerPendingPermission.handled = true;
            if (lastCallerPendingPermission.timer) clearTimeout(lastCallerPendingPermission.timer);
            if (cmd === 'call 1') {
              const { callerJid, callerName, honorific, sessionKey: callSess } = lastCallerPendingPermission;
              await sendWhatsAppMessage(replyJid, `✅ *Boss!* Main abhi *${callerName}* ko Voice Note 🎤 bhej kar handle kar raha hoon!`, 'wa2');
              await engageCallerWithAliAhmadVoice(callerJid, callerName, honorific, callSess);
            } else {
              await sendWhatsAppMessage(replyJid, `👍 *Theek hai Boss!* Aap khud call attend kar lein.`, 'wa2');
            }
            continue;
          }

          // AUTO HUMAN-TAKEOVER CHECK: If CEO manually replied to this client (or paused them), stay 100% SILENT!
          const existingPausedRec = clientMemoryDB[replyJid] || (realPhone ? Object.values(clientMemoryDB).find(c => String(c.phone || '').replace(/[^0-9]/g, '').endsWith(realPhone.slice(-10))) : null);
          if (existingPausedRec && existingPausedRec.pausedUntil && existingPausedRec.pausedUntil > Date.now()) {
            const minsLeft = Math.max(1, Math.round((existingPausedRec.pausedUntil - Date.now()) / 60000));
            addLog(`⏸️ [Human Takeover Shield] Staying SILENT for ${pushName} (${minsLeft} min pause remaining).`);
            continue;
          }

          // Voice Notes Permanently Disabled (No garbled STT transcription or robotic TTS voice!)
          if (audioMsg) {
            const honorific = guessHonorificFromName(pushName);
            const politeTextOnly = `Jee ${honorific.enHonorific}, abhi office mein shor ki wajah se voice note clear sun nahi pa raha — baraye meharbani apna sawal text message mein likh dein taake main aapko foran bilkul sahi aur mukammal guide kar sakoon!`;
            addLog(`[Voice Note Ignored -> Text-Only Mode] From ${pushName} (${audioMsg.seconds || '?'}s) — Politely asked client to type in text.`);
            await simulateHumanPresenceBeforeReply(sock, replyJid, msg.key, false, politeTextOnly.length);
            await sendWhatsAppMessage(replyJid, politeTextOnly, 'wa2');
            queueClientForDaily7PMReport(replyJid, pushName, realPhone || replyJid, `[Sent ${audioMsg.seconds || '?'}s Voice Note — Asked to type text]`, politeTextOnly, { summary: 'Client sent a voice note; asked to reply in text' }, null);
            continue;
          }

          if (!text.trim()) continue;
          if (!isVoiceMessage) {
            addLog(`[Client -> 0343-4762264] ${pushName} (${realPhone ? '+' + realPhone : replyJid}): "${text}"`);
          }

          const cooldownKey = `wa2:${replyJid}:${text.trim().toLowerCase()}`;
          if (!isVoiceMessage && repliedCooldown.has(cooldownKey) && Date.now() - repliedCooldown.get(cooldownKey) < 5000) {
            continue;
          }
          repliedCooldown.set(cooldownKey, Date.now());

          await processClientMessageWithAliAhmad('wa2', replyJid, pushName, realPhone, text, isVoiceMessage, msg.key, isDocumentOrPhotoUpload);
          continue;
        }

        // =========================================================================
        // CASE B: WA1 (0325-7938125 — CEO PERSONAL NUMBER) -> 100% DISABLED FOR PRIVACY!
        // Personal messages on 0325 are NEVER read, transcribed, logged, or stored anywhere.
        // =========================================================================
        if (sessionKey === 'wa1') {
          continue;
        }
       } catch (msgErr) {
        addLog(`❌ [messages.upsert Error] ${msgErr.message}`);
       }
      }
    });
  } catch (err) {
    addLog(`[${sessionKey.toUpperCase()}] Error: ${err.message}`);
    setTimeout(() => startSession(sessionKey), 5000);
  }
}

// Daily 7:00 PM (19:00 PKT) Lead Digest Queue — NO per-message lead spam on 0325-7938125!
const dailyPendingLeads = new Map();
let lastDailyReportDate = '';

function queueClientForDaily7PMReport(clientJid, clientName, clientPhoneOrJid, lastClientMsg, lastAliReply, leadStatus, sentFileName) {
  const clientRecord = clientMemoryDB[clientJid] || {};
  const summary = leadStatus?.updatedClientNotes || leadStatus?.summary || clientRecord.notes || lastClientMsg;
  const totalMsgs = (clientRecord.messages || []).filter(m => m.role === 'user').length;
  const docChecklist = updateDocumentChecklist(clientRecord, '', false);

  dailyPendingLeads.set(clientJid, {
    clientName: clientRecord.name || clientName,
    clientContact: clientPhoneOrJid,
    leadScore: clientRecord.leadScore || 'WARM',
    serviceTopic: clientRecord.serviceTopic || 'Travel & Visa Inquiry',
    docSummary: docChecklist.summary,
    totalMsgs,
    summary,
    lastClientMsg,
    lastAliReply,
    sentFileName: sentFileName || dailyPendingLeads.get(clientJid)?.sentFileName || '',
    updatedAt: new Date().toLocaleTimeString()
  });

  clientRecord.pendingDailyReport = true;
  saveClientMemory();
  addLog(`[Daily 7PM Digest] Queued/Updated ${clientRecord.leadScore || 'WARM'} lead for ${clientName} (Total queued: ${dailyPendingLeads.size}).`);
}

async function sendDaily7PMLeadDigestToCEO(forceManual = false) {
  if (dailyPendingLeads.size === 0) {
    if (forceManual) {
      await sendWhatsAppMessage(CEO_PERSONAL_NUMBER, `📋 *DAILY 7:00 PM LEAD REPORT (AL-BAHR TRAVELS)*\nآج ابھی تک کوئی نئی کلائنٹ لیڈ جمع نہیں ہوئی۔`, 'wa2');
    }
    return;
  }

  // Sort leads by priority: 🔥 HOT first -> 🟡 WARM second -> ⚪ COLD last!
  const rank = { HOT: 0, WARM: 1, COLD: 2 };
  const sortedLeads = [...dailyPendingLeads.entries()].sort((a, b) => (rank[a[1].leadScore] ?? 2) - (rank[b[1].leadScore] ?? 2));
  const hotCount = sortedLeads.filter(([, v]) => v.leadScore === 'HOT').length;
  const warmCount = sortedLeads.filter(([, v]) => v.leadScore === 'WARM').length;

  let report =
    `📋 *DAILY 7:00 PM PRIORITIZED LEADS REPORT*\n` +
    `*AL-BAHR HORIZON TRAVELS & CONSULTANTS*\n` +
    `📅 *Date:* ${new Date().toLocaleDateString('en-PK')} | 🕖 *7:00 PM Digest*\n` +
    `👥 *Total Active Today:* ${sortedLeads.length} (🔥 Hot: ${hotCount} | 🟡 Warm: ${warmCount})\n` +
    `━━━━━━━━━━━━━━━━━━\n\n`;

  let idx = 1;
  for (const [jid, item] of sortedLeads) {
    const cleanPhone = (item.clientContact || '').replace(/[^0-9]/g, '');
    const phoneDisplay = cleanPhone.startsWith('92') ? `+${cleanPhone} (https://wa.me/${cleanPhone})` : item.clientContact;
    const badge = item.leadScore === 'HOT' ? '🔥 HOT LEAD' : (item.leadScore === 'WARM' ? '🟡 WARM' : '⚪ INQUIRY');
    report +=
      `*${idx}. [${badge}] 👤 ${item.clientName}*\n` +
      `📱 *Contact:* ${phoneDisplay}\n` +
      `✈️ *Service:* ${item.serviceTopic || 'Visa / Umrah'}\n` +
      `📄 *Docs:* ${item.docSummary || 'Not submitted yet'}\n` +
      `💬 *Messages:* ${item.totalMsgs} (Last at ${item.updatedAt})\n` +
      `🎯 *Summary:* ${item.summary}\n` +
      (item.sentFileName ? `📎 *Files Sent:* ${item.sentFileName}\n` : '') +
      `🔚 *Last Message:* "${item.lastClientMsg.substring(0, 120)}"\n` +
      `──────────────────\n`;
    idx++;
  }

  report += `✅ *All clients were guided by Ali Ahmad.* (Reply *"crm"* anytime for Excel/CSV export!)`;

  try {
    await sendWhatsAppMessage(CEO_PERSONAL_NUMBER, report, 'wa2');
    addLog(`🕖 [Daily 7:00 PM Report Sent -> 0325-7938125] Sent prioritized digest of ${sortedLeads.length} clients (Hot: ${hotCount})!`);
    if (!forceManual) {
      dailyPendingLeads.clear();
    }
  } catch (e) {
    addLog(`[Daily 7PM Report Error] ${e.message}`);
  }
}

setInterval(() => {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  if (now.getHours() === 19 && now.getMinutes() === 0 && lastDailyReportDate !== dateStr) {
    lastDailyReportDate = dateStr;
    sendDaily7PMLeadDigestToCEO(false);
  }

  // Smart 4-Hour Warm Sales Follow-Up: skips paused clients (Human Takeover) and clients who already submitted docs!
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
  for (const [jid, rec] of Object.entries(clientMemoryDB)) {
    if (
      rec &&
      rec.lastClientActivityMs &&
      !rec.followUpSent &&
      !rec.documentsReceived &&
      !(rec.pausedUntil && rec.pausedUntil > Date.now()) &&
      (rec.messages || []).length >= 2 &&
      Date.now() - rec.lastClientActivityMs >= FOUR_HOURS_MS &&
      Date.now() - rec.lastClientActivityMs <= FOUR_HOURS_MS + 1800000 &&
      !jid.includes('156259768643587') &&
      !jid.includes('923257938125')
    ) {
      rec.followUpSent = true;
      saveClientMemory();
      const honorific = guessHonorificFromName(rec.name);
      const titleUr = honorific.gender === 'Female' ? 'محترمہ' : 'سر';
      const followUpMsg = `محترم ${titleUr}، میں علی احمد بات کر رہا ہوں، ال بحر، ہورائزن ٹریولز اینڈ کنسلٹنٹس لاہور سے۔ آپ نے آج ویزا یا عمرہ پیکج کے حوالے سے معلومات لی تھیں — ہمارے اس بیچ کی سیٹیں فائنل ہو رہی ہیں، اگر آپ کا کوئی بھی سوال باقی ہے یا آپ اپنی سیٹ ہولڈ کروانا چاہتے ہیں تو مجھے بتا دیں تاکہ میں آپ کے نام کی پرائیورٹی سلاٹ محفوظ رکھوں۔`;
      sendWhatsAppMessage(jid, followUpMsg, 'wa2').catch(() => {});
      addLog(`🔄 [Smart 4-Hour Follow-Up] Sent warm follow-up to ${rec.name} (${jid})`);
    }
  }
}, 30000);

// All Admin Endpoints Strictly Require CEO Admin Password (Mubashir7860)
app.post('/set-0325-mode', async (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid Admin Password' });
  }
  res.json({ success: true, status: '0325 personal tracking is permanently disabled for maximum privacy.' });
});

app.post('/ai-reply', async (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Admin Password Required' });
  }
  try {
    const { From, ClientPhone, ProfileName, Body, IsVoiceNote } = req.body;
    const result = await generateAliAhmadReply(
      From || 'test',
      ProfileName || 'Client',
      ClientPhone || '',
      Body || '',
      Boolean(IsVoiceNote)
    );
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/send-voice', async (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Admin Password Required' });
  }
  try {
    const { to, text, langMode, sessionKey } = req.body;
    if (!to || !text) return res.status(400).json({ success: false, error: 'Missing to/text' });
    await sendAliAhmadVoiceNote(to, text, langMode || 'URDU_SCRIPT', sessionKey || 'wa2');
    res.json({ success: true, to });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/send-media', async (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Admin Password Required' });
  }
  try {
    const { to, query, caption, sessionKey } = req.body;
    const item = await findOrGenerateTravelMedia(query || 'iqama');
    if (!item) return res.status(404).json({ success: false, error: 'No media found' });
    await sendWhatsAppMedia(to, item, caption || `✈️ *AL-BAHR HORIZON TRAVELS & CONSULTANTS*\n📄 ${item.name}\n🌐 www.albahrtravels.com | 📱 0343-4762264`, sessionKey || 'wa2');
    res.json({ success: true, sent: item.name });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// 100% FREE LIVE REAL-TIME VOICE CALL ROOM ENDPOINTS (/call, /live-call-turn)
// ============================================================================
app.get('/call', (req, res) => {
  const callHtmlPath = path.join(__dirname, 'live_call.html');
  if (fs.existsSync(callHtmlPath)) {
    res.sendFile(callHtmlPath);
  } else {
    res.status(404).send('Live call room not found');
  }
});

app.post('/live-call-turn', async (req, res) => {
  try {
    const { jid, name, text, lang, isGreeting } = req.body;
    const callerJid = jid || 'live_caller';
    const callerName = name || 'Valued Client';
    const honorific = guessHonorificFromName(callerName);
    const titleUr = honorific.gender === 'Female' ? 'محترمہ' : 'سر';
    const titleEn = honorific.enHonorific;

    let replyText = '';
    let voiceLang = lang === 'en-US' ? 'PURE_ENGLISH' : 'URDU_SCRIPT';

    if (isGreeting || text === '[CALL_CONNECTED_GREETING]') {
      if (lang === 'en-US') {
        replyText = `Assalam-o-Alaikum ${titleEn}! This is Ali Ahmad speaking live from Al Bahr Horizon Travels and Consultants, Lahore. Welcome to our live voice desk. Please tell me how I can help you today with your Umrah package, work visa, Iqama, or visit visa!`;
      } else {
        replyText = `السلام علیکم ${titleUr}! میں علی احمد لائیو بات کر رہا ہوں، ال بحر، ہورائزن ٹریولز اینڈ کنسلٹنٹس لاہور سے۔ فرمائیں ${titleUr}، میں آج آپ کی عمرہ پیکج، سعودی اقامہ، ورک ویزا یا وزٹ ویزا کے حوالے سے کیا خدمت کر سکتا ہوں؟`;
      }
      addLog(`📞 [Live Call Connected] Ali Ahmad greeted ${callerName} (${callerJid})`);
    } else {
      addLog(`📞 [Live Call Speech from ${callerName}]: "${text}"`);
      const aiRes = await generateAliAhmadReply(callerJid, callerName, callerJid, text, true);
      replyText = aiRes.leadStatus?.voiceScript || aiRes.replyText;
      voiceLang = /[\u0600-\u06FF]/.test(replyText) ? 'URDU_SCRIPT' : aiRes.detectedLanguage;

      // Also if client asked for a poster during the live call, send it to their WhatsApp simultaneously!
      const explicitlyAskedForFile = /\b(poster|posters|photo|pic|image|flyer|brochure|pdf|file|document|bhejo|bhej|send|dikhao)\b|پوسٹر|فائل|تصویر بھیج|پی ڈی ایف/i.test(text);
      if (aiRes.mediaToSend && explicitlyAskedForFile && callerJid.includes('@')) {
        sendWhatsAppMedia(
          callerJid,
          aiRes.mediaToSend,
          `✈️ *AL-BAHR HORIZON TRAVELS & CONSULTANTS*\n📄 ${aiRes.mediaToSend.name}\n🌐 www.albahrtravels.com | 📱 0343-4762264`,
          'wa2'
        ).catch(() => {});
      }

      queueClientForDaily7PMReport(
        callerJid,
        callerName,
        callerJid,
        `📞 [Live Voice Call]: ${text}`,
        replyText,
        aiRes.leadStatus,
        explicitlyAskedForFile ? aiRes.mediaToSend?.name : null
      );
    }

    const tmpOutOgg = path.join(os.tmpdir(), `live_call_out_${Date.now()}.ogg`);
    await execFileAsync('python3', [GENERATE_VOICE_SCRIPT, replyText, voiceLang, tmpOutOgg], { timeout: 25000 });
    const audioBase64 = fs.readFileSync(tmpOutOgg).toString('base64');
    fs.unlinkSync(tmpOutOgg);

    res.json({ success: true, replyText, audioBase64 });
  } catch (err) {
    addLog(`[Live Call Turn Error] ${err.message}`);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/live-call-audio-turn', async (req, res) => {
  try {
    const { jid, name, audioBase64, lang } = req.body;
    const tmpInOgg = path.join(os.tmpdir(), `live_call_in_${Date.now()}.ogg`);
    fs.writeFileSync(tmpInOgg, Buffer.from(audioBase64, 'base64'));
    let transcript = '';
    try {
      const { stdout } = await execFileAsync('python3', [TRANSCRIBE_SCRIPT, tmpInOgg], { timeout: 20000 });
      transcript = (stdout || '').trim();
    } catch (e) {}
    if (fs.existsSync(tmpInOgg)) fs.unlinkSync(tmpInOgg);

    if (!transcript) {
      return res.json({ success: true, transcript: '', replyText: 'جی سر، آپ کی آواز صاف نہیں آئی، براہ کرم دوبارہ بولیں۔', audioBase64: '' });
    }

    const callerJid = jid || 'live_caller';
    const callerName = name || 'Valued Client';
    const aiRes = await generateAliAhmadReply(callerJid, callerName, callerJid, transcript, true);
    const replyText = aiRes.leadStatus?.voiceScript || aiRes.replyText;
    const voiceLang = /[\u0600-\u06FF]/.test(replyText) ? 'URDU_SCRIPT' : aiRes.detectedLanguage;

    const tmpOutOgg = path.join(os.tmpdir(), `live_call_out_${Date.now()}.ogg`);
    await execFileAsync('python3', [GENERATE_VOICE_SCRIPT, replyText, voiceLang, tmpOutOgg], { timeout: 25000 });
    const outBase64 = fs.readFileSync(tmpOutOgg).toString('base64');
    fs.unlinkSync(tmpOutOgg);

    res.json({ success: true, transcript, replyText, audioBase64: outBase64 });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Website Lead Webhook (CORS-protected for www.albahrtravels.com): Instant 5-second WhatsApp reply + Poster + HOT Lead CRM!
const ALLOWED_WEB_ORIGINS = new Set(['https://www.albahrtravels.com', 'https://albahrtravels.com', 'http://localhost:3000']);
app.options('/website-lead', (req, res) => {
  const origin = req.headers.origin || '';
  if (ALLOWED_WEB_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-website-key');
  }
  res.sendStatus(204);
});

app.post('/website-lead', async (req, res) => {
  const origin = req.headers.origin || '';
  if (ALLOWED_WEB_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  const requiredKey = process.env.WEBSITE_LEAD_KEY || '';
  if (requiredKey && req.headers['x-website-key'] !== requiredKey) {
    return res.status(401).json({ success: false, error: 'Unauthorized website webhook key' });
  }
  try {
    const { name, phone, city, destination, service, agency, message } = req.body;
    if (!phone) return res.status(400).json({ success: false, error: 'Missing phone number' });
    const clientName = name || 'Valued Client';
    const honorific = guessHonorificFromName(clientName);
    const titleUr = honorific.gender === 'Female' ? 'محترمہ' : 'سر';
    const topic = [service, destination].filter(Boolean).join(' — ') || 'ویزا اور عمرہ کنسلٹنسی';
    const clientJid = normalizeJid(phone);
    const cleanPhone = String(phone).replace(/[^0-9]/g, '');

    const welcomeMsg =
      `السلام علیکم ${titleUr} ${clientName}! 🌟\n` +
      `میں *علی احمد* بات کر رہا ہوں، *AL-BAHR HORIZON TRAVELS & CONSULTANTS (Lahore)* سے۔\n\n` +
      `ابھی ہماری آفیشل ویب سائٹ (www.albahrtravels.com) پر آپ کی *${topic}* کے حوالے سے انکوائری موصول ہوئی ہے${city ? ` (${city})` : ''}۔ میں نے آپ کی پرائیورٹی فائل نوٹ کر لی ہے — فرمائیں ${titleUr}، میں ابھی آپ کو اس کے مکمل طریقہ کار اور اخراجات کے بارے میں گائیڈ کروں؟`;

    await sendWhatsAppMessage(clientJid, welcomeMsg, 'wa2');

    // Save immediately as 🔥 HOT Lead in CRM memory & 7PM digest + auto-send matching poster!
    clientMemoryDB[clientJid] = {
      ...(clientMemoryDB[clientJid] || {}),
      name: clientName,
      phone: cleanPhone,
      firstSeen: clientMemoryDB[clientJid]?.firstSeen || new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      leadScore: 'HOT',
      serviceTopic: detectServiceTopic(topic),
      notes: `Website Lead (${city || 'Pakistan'}): ${topic}${message ? ' — ' + message : ''}`,
      messages: [
        ...(clientMemoryDB[clientJid]?.messages || []),
        { role: 'assistant', content: welcomeMsg }
      ].slice(-24)
    };
    saveClientMemory();
    queueClientForDaily7PMReport(clientJid, clientName, cleanPhone, `🌐 Website Form: ${topic}`, welcomeMsg, { summary: clientMemoryDB[clientJid].notes }, null);

    const autoPoster = await findOrGenerateTravelMedia(topic).catch(() => null);
    if (autoPoster) {
      sendWhatsAppMedia(clientJid, autoPoster, `✈️ *AL-BAHR HORIZON TRAVELS & CONSULTANTS*\n🌐 www.albahrtravels.com | 📱 0343-4762264`, 'wa2').catch(() => {});
    }

    const ceoAlert =
      `🌐 *HOT WEBSITE LEAD (www.albahrtravels.com)*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 *Name:* ${clientName}\n` +
      `📱 *WhatsApp:* +${cleanPhone} (https://wa.me/${cleanPhone})\n` +
      `🏙️ *City:* ${city || 'N/A'}\n` +
      `✈️ *Service / Destination:* ${topic}\n` +
      (agency ? `🏢 *Agency (B2B):* ${agency}\n` : '') +
      `━━━━━━━━━━━━━━━━━━\n` +
      `✅ *Ali Ahmad has already contacted this client on WhatsApp${autoPoster ? ' + sent poster' : ''}!*`;
    sendWhatsAppMessage(CEO_PERSONAL_NUMBER, ceoAlert, 'wa2').catch(() => {});

    res.json({ success: true, contacted: phone, leadScore: 'HOT' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Official Meta WhatsApp Business Cloud API Webhook (0% Ban Risk — ready when WA_PROVIDER=cloud_api)
app.get('/meta-webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === META_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

app.post('/meta-webhook', async (req, res) => {
  res.sendStatus(200); // Acknowledge Meta immediately
  try {
    const entry = req.body?.entry?.[0]?.changes?.[0]?.value;
    const msg = entry?.messages?.[0];
    if (!msg || !msg.from) return;
    const contactName = entry?.contacts?.[0]?.profile?.name || 'Valued Client';
    const text = msg.text?.body || msg.image?.caption || msg.document?.caption || '';
    const isDoc = msg.type === 'image' || msg.type === 'document';
    if (!text && !isDoc) return;
    const clientJid = `${msg.from}@s.whatsapp.net`;
    await processClientMessageWithAliAhmad('wa2', clientJid, contactName, msg.from, text || '[Client sent document/photo]', false, null, isDoc);
  } catch (e) {
    addLog(`[Meta Cloud API Webhook Error] ${e.message}`);
  }
});

// Admin-Protected 1-Click Fresh QR Re-Link for 0343-4762264 (permanently cures desynchronized Bad MAC Signal sessions!)
app.post('/reset-0343-session', async (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid Admin Password' });
  }
  try {
    addLog('🔄 [Admin QR Reset] Clearing stale wa_auth_info_2 Signal keys and generating fresh QR for 0343-4762264...');
    try {
      if (sessions.wa2.sock) {
        sessions.wa2.sock.end(undefined);
        sessions.wa2.sock = null;
      }
    } catch (e) {}
    if (fs.existsSync(sessions.wa2.authDir)) {
      fs.rmSync(sessions.wa2.authDir, { recursive: true, force: true });
    }
    fs.mkdirSync(sessions.wa2.authDir, { recursive: true });
    sessions.wa2.qr = null;
    sessions.wa2.status = 'Generating Fresh QR...';
    setTimeout(() => startSession('wa2'), 1200);
    res.json({ success: true, message: 'Stale session cleared. Fresh QR code will appear in 3 seconds!' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/status', (req, res) => {
  if (!isAuthorizedAdmin(req)) {
    return res.status(401).json({
      locked: true,
      error: 'Admin Password Required. All WhatsApp data is locked and encrypted.'
    });
  }
  const catalog = getAvailableMediaCatalog();
  res.json({
    locked: false,
    agentName: 'Ali Ahmad (Zero-Third-Party Encrypted Business AI Specialist)',
    businessWhatsApp0343: {
      number: '0343-4762264',
      status: sessions.wa2.status,
      qr: sessions.wa2.qr
    },
    personalWhatsApp0325: {
      number: '0325-7938125',
      status: '100% Isolated & Private (Never Connected to Cloud/Third-Parties 🔒)',
      contacts: []
    },
    privacyShield: {
      n8nWebhook: 'PERMANENTLY_DISABLED',
      externalSearchLeak: 'PERMANENTLY_DISABLED',
      piiRedaction: 'ACTIVE (Phones, CNICs, Passports, Emails stripped before AI)',
      aiDataRetention: 'DENIED (provider.data_collection = deny)',
      personal0325Tracking: 'PERMANENTLY_DISABLED'
    },
    savedClientsCount: Object.keys(clientMemoryDB).length,
    queuedFor7PMCount: dailyPendingLeads.size,
    indexedPostersAndFilesCount: catalog.length,
    logs: recentLogs
  });
});

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Al-Bahr Travels — Zero-Leak Encrypted Admin Console</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 20px; }
    .container { max-width: 960px; margin: 0 auto; }
    .card { background: #1e293b; border-radius: 16px; padding: 22px; border: 1px solid #334155; margin-bottom: 18px; }
    h1 { margin: 0 0 8px 0; color: #22c55e; font-size: 22px; }
    h2 { margin: 0 0 12px 0; color: #38bdf8; font-size: 18px; }
    .badge { display: inline-block; padding: 4px 11px; border-radius: 999px; font-weight: 600; font-size: 12px; }
    .Connected { background: #166534; color: #dcfce7; }
    .btn { cursor: pointer; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 700; font-size: 13px; transition: 0.15s; }
    .btn-client { background: #16a34a; color: #fff; }
    .logs { background: #020617; color: #38bdf8; font-family: monospace; padding: 14px; border-radius: 10px; height: 220px; overflow-y: auto; font-size: 12px; margin-top: 10px; border: 1px solid #334155; }
    .lock-screen { max-width: 420px; margin: 80px auto; text-align: center; background: #1e293b; padding: 32px; border-radius: 16px; border: 1px solid #22c55e; box-shadow: 0 15px 40px rgba(0,0,0,0.6); }
    .pin-input { width: 100%; padding: 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 16px; margin: 14px 0; text-align: center; box-sizing: border-box; }
  </style>
</head>
<body>
  <div id="lock-view" class="lock-screen">
    <div style="font-size:42px;">🔒</div>
    <h1 style="margin-top:10px;">Al-Bahr Travels Security Vault</h1>
    <div style="color:#94a3b8;font-size:13px;">Zero-Third-Party Encrypted Admin Console. Enter CEO Admin Password to unlock:</div>
    <input type="password" id="pin-box" class="pin-input" placeholder="Enter Admin Password" onkeydown="if(event.key==='Enter') unlock()" />
    <button class="btn btn-client" style="width:100%;padding:12px;" onclick="unlock()">🔓 Unlock Vault</button>
    <div id="lock-err" style="color:#ef4444;font-size:13px;margin-top:10px;"></div>
  </div>

  <div id="dashboard-view" class="container" style="display:none;">
    <div class="card" style="border-color:#22c55e;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h1>🔒 AL-BAHR HORIZON TRAVELS — Zero-Leak Security Console</h1>
        <button class="btn" style="background:#ef4444;color:#fff;" onclick="lockNow()">🔒 Lock Vault</button>
      </div>
      <div style="color:#cbd5e1; font-size:14px; line-height:1.9; margin-top:10px;">
        🟢 <strong>Official Business Line (0343-4762264):</strong> <span id="st-0343" class="badge Connected">Loading...</span>
        <button class="btn" style="background:#f59e0b;color:#0f172a;margin-left:10px;padding:5px 12px;font-size:12px;" onclick="resetQr()">🔄 Re-Link 0343 QR (Fix Bad MAC)</button><br/>
        🔒 <strong>CEO Personal Number (0325-7938125):</strong> <strong>100% Isolated & Never Connected to Cloud/Web</strong> (Zero Personal Chat Access)<br/>
        🚫 <strong>n8n & Third-Party Webhooks:</strong> <strong>100% Removed & Blocked</strong><br/>
        🛡️ <strong>AI PII Anonymizer:</strong> Phone numbers, CNICs, Passports & Names are stripped before AI generation (<code>data_collection: deny</code>)<br/>
        🕖 <strong>Daily Lead Report:</strong> Sends from 0343 to 0325 at <strong>7:00 PM</strong> (<span id="q-count">0</span> leads today • <span id="mem-count">0</span> total clients)
      </div>
      <div id="qr-panel" style="display:none;margin-top:16px;padding:16px;background:#0f172a;border-radius:12px;text-align:center;border:1px solid #f59e0b;">
        <div style="font-weight:700;color:#fbbf24;margin-bottom:10px;">📱 Scan This Fresh QR Code From WhatsApp Business (0343-4762264) → Linked Devices</div>
        <img id="qr-img" style="width:240px;height:240px;background:#fff;padding:10px;border-radius:10px;" />
      </div>
    </div>

    <div class="card">
      <div style="font-weight:600; font-size:15px;">Masked System Health Logs (Phones & Names Anonymized):</div>
      <div id="logs" class="logs">Loading...</div>
    </div>
  </div>

  <script>
    let adminPin = sessionStorage.getItem('albahr_pin') || '';

    function unlock() {
      adminPin = document.getElementById('pin-box').value.trim();
      sessionStorage.setItem('albahr_pin', adminPin);
      poll();
    }

    function lockNow() {
      adminPin = '';
      sessionStorage.removeItem('albahr_pin');
      document.getElementById('dashboard-view').style.display = 'none';
      document.getElementById('lock-view').style.display = 'block';
    }

    async function resetQr() {
      if (!confirm('Reset stale 0343-4762264 session and generate a fresh QR code to scan?')) return;
      await fetch('/reset-0343-session', { method: 'POST', headers: { 'x-admin-pin': adminPin } });
      poll();
    }

    async function poll() {
      if (!adminPin) return;
      try {
        const res = await fetch('/status', { headers: { 'x-admin-pin': adminPin } });
        if (res.status === 401) {
          document.getElementById('lock-err').textContent = 'Invalid Admin Password!';
          document.getElementById('dashboard-view').style.display = 'none';
          document.getElementById('lock-view').style.display = 'block';
          return;
        }
        const data = await res.json();
        document.getElementById('lock-view').style.display = 'none';
        document.getElementById('dashboard-view').style.display = 'block';
        document.getElementById('st-0343').textContent = data.businessWhatsApp0343.status;
        const qrPanel = document.getElementById('qr-panel');
        if (data.businessWhatsApp0343.qr) {
          document.getElementById('qr-img').src = data.businessWhatsApp0343.qr;
          qrPanel.style.display = 'block';
        } else {
          qrPanel.style.display = 'none';
        }
        document.getElementById('mem-count').textContent = data.savedClientsCount;
        document.getElementById('q-count').textContent = data.queuedFor7PMCount;
        document.getElementById('logs').innerHTML = (data.logs || []).map(l => '<div>' + l + '</div>').join('');
      } catch (e) {}
    }
    if (adminPin) poll();
    setInterval(poll, 3000);
  </script>
</body>
</html>`);
});

app.listen(PORT, () => {
  sessions.wa1.status = '100% Isolated & Private (Zero Cloud Tracking 🔒)';
  addLog(`Ali Ahmad Zero-Leak Encrypted Business AI running on http://localhost:${PORT}`);
  addLog(`0343-4762264 = 100% Auto-Reply | 0325-7938125 = 100% Private (Never tracked; receives 7:00 PM Daily Lead Digest from 0343).`);
  // ONLY connect Official Business Number 0343-4762264 (wa2). NEVER connect or track personal number 0325-7938125 (wa1)!
  startSession('wa2');
});
