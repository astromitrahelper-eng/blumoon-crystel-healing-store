import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_STORE_DOMAIN = 'blumoonckenterprise.com';
const TELEGRAM_BOT_USERNAME = 'AstroMtra_bot';
const TELEGRAM_BOT_URL = 'https://t.me/AstroMtra_bot';
const PRIMARY_ADMIN_EMAIL = 'astromitrahelper@gmail.com';

interface RateEntry {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateEntry>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${req.path}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);
    if (!entry || now > entry.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    }
    entry.count += 1;
    return next();
  };
}

function verifySameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (!origin) return next();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const requestHost = req.headers.host || '';
  const allowedHosts = new Set<string>([
    PRIMARY_STORE_DOMAIN,
    `www.${PRIMARY_STORE_DOMAIN}`,
  ]);
  if (forwardedHost) allowedHosts.add(forwardedHost);
  if (requestHost) allowedHosts.add(requestHost);
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  try {
    const originHost = new URL(origin).host;
    if (!allowedHosts.has(originHost)) {
      return res.status(403).json({ error: 'Cross-origin mutation rejected.' });
    }
  } catch {
    return res.status(403).json({ error: 'Invalid origin header.' });
  }
  return next();
}

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseAppletConfig | null = null;
function getFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf-8');
    cachedFirebaseConfig = JSON.parse(raw) as FirebaseAppletConfig;
    return cachedFirebaseConfig;
  } catch {
    return null;
  }
}

interface CatalogSummaryCache {
  text: string;
  fetchedAt: number;
}
let catalogCache: CatalogSummaryCache | null = null;

function readFirestoreField(field: Record<string, unknown> | undefined): string {
  if (!field) return '';
  if (typeof field.stringValue === 'string') return field.stringValue;
  if (typeof field.integerValue === 'string' || typeof field.integerValue === 'number') {
    return String(field.integerValue);
  }
  if (typeof field.doubleValue === 'number') return String(field.doubleValue);
  if (typeof field.booleanValue === 'boolean') return String(field.booleanValue);
  return '';
}

async function fetchLiveStoreContext(): Promise<string> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < 60_000) {
    return catalogCache.text;
  }
  const fb = getFirebaseConfig();
  const fallback = [
    'Store: Bluemoon Crystal Healing Store (Parent Company: Bluemoon CK Enterprises)',
    `Telegram Bot: ${TELEGRAM_BOT_URL}`,
    'Payment Methods: UPI QR Code & UPI ID (my-astroai@ptaxis) with UTR reference, and Cash on Delivery (COD).',
    'Categories: Natural Crystals (Amethyst, Rose Quartz, Clear Quartz, Citrine, Black Tourmaline, Tiger Eye, Selenite), Gemstones, Rudraksha, Crystal Bracelets, Mala & Japa Beads, Spiritual Accessories.',
    'Shipping: Assam Local (PIN 78xxxx), North East India (PIN 79xxxx), Pan-India Courier Network.',
  ].join('\n');

  if (!fb?.projectId || !fb?.firestoreDatabaseId) {
    return fallback;
  }

  const base = `https://firestore.googleapis.com/v1/projects/${fb.projectId}/databases/${fb.firestoreDatabaseId}/documents`;
  try {
    const [prodRes, ruleRes, settingsRes] = await Promise.all([
      fetch(`${base}/products?pageSize=40`),
      fetch(`${base}/shipping_rules?pageSize=15`),
      fetch(`${base}/store_settings/general`),
    ]);

    const lines: string[] = [
      'Store: Bluemoon Crystal Healing Store (Parent Company: Bluemoon CK Enterprises)',
      `Official Telegram Bot: ${TELEGRAM_BOT_URL} (@${TELEGRAM_BOT_USERNAME})`,
    ];

    if (settingsRes.ok) {
      const sDoc = (await settingsRes.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      const f = sDoc.fields || {};
      const domain = readFirestoreField(f.domain) || PRIMARY_STORE_DOMAIN;
      const upiId = readFirestoreField(f.upiId) || 'my-astroai@ptaxis';
      const supportEmail = readFirestoreField(f.supportEmail) || 'support@bluemoonck.com';
      const address = readFirestoreField(f.businessAddress);
      const whatsapp = readFirestoreField(f.whatsappNumber);
      lines.push(`Website: https://${domain}`);
      lines.push(`Accepted Payments: UPI QR & UPI ID (${upiId}), Cash on Delivery (COD).`);
      if (supportEmail) lines.push(`Support Email: ${supportEmail}`);
      if (whatsapp) lines.push(`WhatsApp: ${whatsapp}`);
      if (address) lines.push(`Location: ${address}`);
    } else {
      lines.push(`Website: https://${PRIMARY_STORE_DOMAIN}`);
      lines.push('Accepted Payments: UPI QR & UPI ID (my-astroai@ptaxis), Cash on Delivery (COD).');
    }

    if (prodRes.ok) {
      const pJson = (await prodRes.json()) as {
        documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
      };
      const docs = pJson.documents || [];
      if (docs.length > 0) {
        lines.push('Live Product Catalog:');
        for (const docItem of docs) {
          const f = docItem.fields || {};
          const isActive = readFirestoreField(f.isActive) !== 'false';
          if (!isActive) continue;
          const nameEn = readFirestoreField(f.nameEn);
          const nameAs = readFirestoreField(f.nameAs);
          const price = readFirestoreField(f.price);
          const discountPrice = readFirestoreField(f.discountPrice);
          const stock = readFirestoreField(f.stockQuantity);
          const material = readFirestoreField(f.material);
          const origin = readFirestoreField(f.origin);
          const effectivePrice = discountPrice ? `₹${discountPrice} (MRP ₹${price})` : `₹${price}`;
          lines.push(
            `- ${nameEn} / ${nameAs}: ${effectivePrice}, Stock: ${stock || '0'}, Material: ${material}${origin ? `, Origin: ${origin}` : ''}`
          );
        }
      }
    }

    if (ruleRes.ok) {
      const rJson = (await ruleRes.json()) as {
        documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
      };
      const rules = rJson.documents || [];
      if (rules.length > 0) {
        lines.push('Shipping Zones:');
        for (const ruleItem of rules) {
          const f = ruleItem.fields || {};
          lines.push(
            `- ${readFirestoreField(f.zoneNameEn)} (${readFirestoreField(f.zoneNameAs)}): Charge ₹${readFirestoreField(f.baseCharge)}, Free above ₹${readFirestoreField(f.freeShippingAbove)}, Est: ${readFirestoreField(f.estimatedDays)}`
          );
        }
      }
    }

    const compiled = lines.join('\n');
    catalogCache = { text: compiled, fetchedAt: Date.now() };
    return compiled;
  } catch {
    return fallback;
  }
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateStoreAssistantReply(
  conversation: Array<{ role: 'user' | 'assistant'; text: string }>,
  langHint: 'as' | 'en' = 'as'
): Promise<{ reply: string; error?: string; status?: number }> {
  const ai = createGeminiClient();
  if (!ai) {
    return {
      reply: '',
      error: 'GEMINI_NOT_CONFIGURED',
      status: 503,
    };
  }

  const storeContext = await fetchLiveStoreContext();
  const systemInstruction = [
    'You are the official bilingual customer support assistant for BLUEMOON CRYSTAL HEALING STORE (Parent Company: BLUEMOON CK ENTERPRISES).',
    `Official Telegram Bot: ${TELEGRAM_BOT_URL} (@${TELEGRAM_BOT_USERNAME}).`,
    'Language rules: Support ONLY Assamese (অসমীয়া) and English. Never use Hindi. Reply in Assamese if the customer writes in Assamese (or when preferred language is Assamese and message is ambiguous), and reply in English if the customer writes in English.',
    'Accuracy rules: Base every price, stock count, shipping charge, UPI ID, and product detail strictly on the Live Store Context below. Never invent unverified certifications, origins, delivery guarantees, or medical/cure claims. Frame crystal and Rudraksha traditions respectfully as cultural beliefs.',
    'Keep answers concise, warm, helpful, and easy to read on mobile (under 180 words unless listing multiple requested products).',
    '',
    'LIVE STORE CONTEXT:',
    storeContext,
  ].join('\n');

  const formattedTranscript = conversation
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Customer' : 'Assistant'}: ${m.text}`)
    .join('\n');

  const prompt = `${formattedTranscript}\n(Preferred interface language: ${langHint === 'as' ? 'Assamese' : 'English'})\nAssistant:`;

  const maxAttempts = 3;
  let lastErrorMsg = 'Assistant request failed.';
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const text = (response.text || '').trim();
      if (!text) {
        return { reply: '', error: 'Empty response from assistant.', status: 502 };
      }
      return { reply: text };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Assistant request failed.';
      lastErrorMsg = rawMsg;
      try {
        const parsed = JSON.parse(rawMsg) as { error?: { message?: string } };
        if (parsed?.error?.message) lastErrorMsg = parsed.error.message;
      } catch {
        // Keep raw message if not JSON
      }
      const isTransient =
        rawMsg.includes('503') ||
        rawMsg.includes('UNAVAILABLE') ||
        rawMsg.includes('429') ||
        rawMsg.includes('RESOURCE_EXHAUSTED');
      if (isTransient && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
        continue;
      }
      console.error('Gemini chat error:', err);
      break;
    }
  }
  return {
    reply: '',
    error: lastErrorMsg,
    status: 502,
  };
}

async function sendTelegramMessage(
  chatId: string | number,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: 'TELEGRAM_NOT_CONFIGURED' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4000),
      }),
    });
    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description || 'Telegram sendMessage failed.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Telegram API error.' };
  }
}

async function verifyAdminBearerToken(req: Request): Promise<{ ok: boolean; email?: string }> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return { ok: false };
  const idToken = authHeader.slice(7).trim();
  const fb = getFirebaseConfig();
  if (!idToken || !fb?.apiKey) return { ok: false };
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fb.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.emailVerified || !user.email || !user.localId) return { ok: false };
    if (user.email === PRIMARY_ADMIN_EMAIL) return { ok: true, email: user.email };

    const adminDocRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${fb.projectId}/databases/${fb.firestoreDatabaseId}/documents/admins/${encodeURIComponent(user.localId)}`,
      { headers: { Authorization: `Bearer ${idToken}` } }
    );
    if (adminDocRes.ok) return { ok: true, email: user.email };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers (preserving iframe embedding compatibility)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Webhook route requires raw body for signature verification
  app.post(
    '/api/payments/razorpay/webhook',
    express.raw({ type: 'application/json' }),
    (req: Request, res: Response) => {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
      if (!webhookSecret) {
        return res.status(503).json({ error: 'Webhook secret not configured.' });
      }
      const signature = req.headers['x-razorpay-signature'];
      if (typeof signature !== 'string') {
        return res.status(400).json({ error: 'Missing x-razorpay-signature header.' });
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature, 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(400).json({ error: 'Invalid webhook signature.' });
      }
      return res.status(200).json({ received: true });
    }
  );

  app.use(express.json({ limit: '1mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      store: 'Bluemoon Crystal Healing Store',
      enterprise: 'Bluemoon CK Enterprises',
      timestamp: new Date().toISOString(),
    });
  });

  // Public payment gateway availability (never exposes secrets)
  app.get('/api/payments/config', rateLimit(60, 60_000), (_req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    res.json({
      razorpayConfigured: Boolean(keyId && keySecret),
      razorpayKeyId: keyId && keySecret ? keyId : null,
      currency: 'INR',
    });
  });

  // Create Razorpay order on server
  app.post(
    '/api/payments/razorpay/create-order',
    rateLimit(20, 60_000),
    verifySameOrigin,
    async (req: Request, res: Response) => {
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keyId || !keySecret) {
        return res.status(503).json({
          error: 'RAZORPAY_NOT_CONFIGURED',
          message:
            'Razorpay server credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured yet.',
        });
      }

      const { amountInr, receipt, orderId } = req.body as {
        amountInr?: number;
        receipt?: string;
        orderId?: string;
      };

      if (typeof amountInr !== 'number' || !Number.isFinite(amountInr) || amountInr <= 0) {
        return res.status(400).json({ error: 'Valid positive amountInr is required.' });
      }

      const amountPaise = Math.round(amountInr * 100);
      const safeReceipt = String(receipt || orderId || `rcpt_${Date.now()}`)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 40);

      try {
        const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const response = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt: safeReceipt,
          }),
        });

        const payload = await response.json();
        if (!response.ok) {
          return res.status(response.status).json({
            error: 'RAZORPAY_ORDER_FAILED',
            message: payload?.error?.description || 'Failed to create Razorpay order.',
          });
        }
        return res.json({
          id: payload.id,
          amount: payload.amount,
          currency: payload.currency,
          receipt: payload.receipt,
          keyId,
        });
      } catch (err) {
        console.error('Razorpay order creation error:', err);
        return res.status(502).json({ error: 'Payment gateway communication failed.' });
      }
    }
  );

  // Verify Razorpay HMAC-SHA256 payment signature
  app.post(
    '/api/payments/razorpay/verify',
    rateLimit(25, 60_000),
    verifySameOrigin,
    (req: Request, res: Response) => {
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keySecret) {
        return res.status(503).json({
          verified: false,
          error: 'RAZORPAY_NOT_CONFIGURED',
          message: 'Payment verification secret is not configured on the server.',
        });
      }

      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
      };

      if (
        typeof razorpay_order_id !== 'string' ||
        typeof razorpay_payment_id !== 'string' ||
        typeof razorpay_signature !== 'string' ||
        !razorpay_order_id ||
        !razorpay_payment_id ||
        !razorpay_signature
      ) {
        return res.status(400).json({ verified: false, error: 'Missing payment verification fields.' });
      }

      const expected = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      const sigBuf = Buffer.from(razorpay_signature, 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      const isValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

      if (!isValid) {
        return res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
      }

      return res.json({
        verified: true,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
      });
    }
  );

  // Indian PIN code shipping zone lookup helper
  app.get('/api/shipping/estimate', rateLimit(60, 60_000), (req: Request, res: Response) => {
    const pin = String(req.query.pin || '').trim();
    if (!/^[1-9][0-9]{5}$/.test(pin)) {
      return res.status(400).json({ serviceable: false, error: 'Please enter a valid 6-digit Indian PIN code.' });
    }
    const prefix2 = pin.slice(0, 2);
    if (prefix2 === '78') {
      return res.json({
        serviceable: true,
        zone: 'Assam Local & Regional',
        pinCode: pin,
        noteEn: 'Verified Assam PIN range — dispatch details are confirmed by our logistics partner upon packing.',
        noteAs: 'অসমৰ পিন ক’ড — পেকিং সম্পূৰ্ণ হোৱাৰ পাছত কুৰিয়াৰ ট্ৰেকিং তথ্য প্ৰদান কৰা হ’ব।',
      });
    }
    if (prefix2 === '79') {
      return res.json({
        serviceable: true,
        zone: 'North East India',
        pinCode: pin,
        noteEn: 'North East India serviceable PIN range — courier tracking provided upon dispatch.',
        noteAs: 'উত্তৰ-পূব ভাৰতৰ পিন ক’ড — প্ৰেৰণৰ পাছত কুৰিয়াৰ ট্ৰেকিং নম্বৰ দিয়া হ’ব।',
      });
    }
    return res.json({
      serviceable: true,
      zone: 'Pan-India Courier Network',
      pinCode: pin,
      noteEn: 'Pan-India serviceable PIN range — courier tracking provided upon dispatch.',
      noteAs: 'সৰ্বভাৰতীয় কুৰিয়াৰ সেৱা উপলব্ধ — প্ৰেৰণৰ পাছত ট্ৰেকিং নম্বৰ প্ৰদান কৰা হ’ব।',
    });
  });

  // Live Customer Chat Assistant (Gemini 4 Hydrogen, server-side)
  app.post('/api/chat', rateLimit(30, 60_000), verifySameOrigin, async (req: Request, res: Response) => {
    const body = req.body as {
      messages?: Array<{ role?: string; text?: string }>;
      lang?: string;
    };
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const cleanMessages = rawMessages
      .filter(
        (m): m is { role: 'user' | 'assistant'; text: string } =>
          (m?.role === 'user' || m?.role === 'assistant') &&
          typeof m?.text === 'string' &&
          m.text.trim().length > 0
      )
      .slice(-10)
      .map((m) => ({
        role: m.role,
        text: m.text.trim().slice(0, 1000),
      }));

    if (cleanMessages.length === 0) {
      return res.status(400).json({ error: 'A message is required.' });
    }

    const langHint = body?.lang === 'en' ? 'en' : 'as';
    const result = await generateStoreAssistantReply(cleanMessages, langHint);
    if (result.error) {
      return res.status(result.status || 500).json({
        error: result.error,
        message:
          result.error === 'GEMINI_NOT_CONFIGURED'
            ? 'GEMINI_API_KEY is not configured in Settings > Secrets.'
            : result.error,
      });
    }
    return res.json({ reply: result.reply });
  });

  // Public Telegram bot status (exposes no secrets)
  app.get('/api/telegram/status', rateLimit(60, 60_000), (_req, res) => {
    res.json({
      botUsername: TELEGRAM_BOT_USERNAME,
      botUrl: TELEGRAM_BOT_URL,
      botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      adminChatConfigured: Boolean(process.env.TELEGRAM_ADMIN_CHAT_ID),
      webhookSecretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET),
    });
  });

  // Forward customer inquiries or order alerts to the store owner's Telegram via @AstroMtra_bot
  app.post(
    '/api/telegram/notify',
    rateLimit(20, 60_000),
    verifySameOrigin,
    async (req: Request, res: Response) => {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
      if (!token || !adminChatId) {
        return res.status(202).json({
          delivered: false,
          reason: 'TELEGRAM_NOT_CONFIGURED',
        });
      }

      const b = req.body as Record<string, unknown>;
      const type = String(b?.type || 'chat_inquiry');
      const clean = (v: unknown, max = 400) =>
        typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';

      let msgText = '';
      if (type === 'order_alert') {
        msgText = [
          '🛍️ New Order Received — Bluemoon Crystal Store',
          `Order #: ${clean(b.orderNumber, 40)}`,
          `Customer: ${clean(b.customerName, 100)}`,
          `City/PIN: ${clean(b.city, 80)}`,
          `Total: ₹${Number(b.finalTotal) || 0}`,
          `Payment: ${clean(b.paymentMethod, 20)}`,
        ].join('\n');
      } else if (type === 'contact_inquiry' || type === 'chat_inquiry') {
        const message = clean(b.message, 1200);
        if (!message) {
          return res.status(400).json({ error: 'Message content is required.' });
        }
        msgText = [
          type === 'contact_inquiry'
            ? '📩 New Contact Us Inquiry — Bluemoon Store'
            : '💬 Customer Chat Inquiry — Bluemoon Store',
          `Name: ${clean(b.name, 100) || 'Customer'}`,
          b.phone ? `Phone: ${clean(b.phone, 25)}` : '',
          b.email ? `Email: ${clean(b.email, 120)}` : '',
          b.subject ? `Subject: ${clean(b.subject, 160)}` : '',
          `Message: ${message}`,
        ]
          .filter(Boolean)
          .join('\n');
      } else {
        return res.status(400).json({ error: 'Unsupported notification type.' });
      }

      const result = await sendTelegramMessage(adminChatId, msgText);
      if (!result.ok) {
        return res.status(502).json({ delivered: false, error: result.error });
      }
      return res.json({ delivered: true });
    }
  );

  // Telegram Bot Webhook receiver for @AstroMtra_bot
  app.post('/api/telegram/webhook', rateLimit(120, 60_000), async (req: Request, res: Response) => {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (expectedSecret) {
      const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      const a = Buffer.from(provided, 'utf8');
      const b = Buffer.from(expectedSecret, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'Invalid Telegram webhook secret.' });
      }
    }

    const update = req.body as {
      message?: {
        chat?: { id?: number | string };
        from?: { first_name?: string; username?: string };
        text?: string;
      };
    };

    const chatId = update?.message?.chat?.id;
    const text = typeof update?.message?.text === 'string' ? update.message.text.trim() : '';
    if (!chatId || !text) {
      return res.json({ ok: true });
    }

    const senderName = update.message?.from?.first_name || 'Customer';
    const senderHandle = update.message?.from?.username ? `@${update.message.from.username}` : '';
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;

    let replyText = '';
    const cmd = text.split(' ')[0].toLowerCase();
    if (cmd === '/start') {
      const storeUrl = `https://${PRIMARY_STORE_DOMAIN}`;
      replyText = [
        `নমস্কাৰ ${senderName}! 🌙 ব্লুমুন ক্ৰিষ্টেল হিলিং ষ্ট’ৰলৈ স্বাগতম।`,
        `Welcome ${senderName} to Bluemoon Crystal Healing Store (Bluemoon CK Enterprises)!`,
        '',
        'আপুনি যিকোনো স্ফটিক, ৰত্ন, ৰুদ্ৰাক্ষ, দাম, শ্বিপিং বা UPI পেমেণ্টৰ বিষয়ে ইয়াতেই প্ৰশ্ন কৰিব পাৰে।',
        'Ask any question in Assamese or English, or use:',
        '/products - সামগ্ৰী আৰু দাম / Featured Products',
        '/upi - UPI পেমেণ্ট তথ্য / UPI Payment Info',
        '/shipping - ডেলিভাৰী নিয়ম / Shipping Info',
        `Store: ${storeUrl}`,
      ].join('\n');
    } else if (cmd === '/upi') {
      replyText = [
        '💳 UPI পেমেণ্ট তথ্য / UPI Payment Details:',
        'UPI ID: my-astroai@ptaxis',
        'চেকআউট পেজত থকা QR ক’ড স্কেন কৰি বা এই UPI ID ত পৰিশোধ কৰি আপোনাৰ ১২-অংকৰ UTR নম্বৰ দাখিল কৰক। Cash on Delivery (COD) ও উপলব্ধ।',
      ].join('\n');
    } else if (cmd === '/products' || cmd === '/shipping' || cmd === '/contact') {
      const topicPrompt =
        cmd === '/products'
          ? 'List our available products with exact INR prices and stock in concise Assamese & English.'
          : cmd === '/shipping'
          ? 'Explain our Assam, North East, and Pan-India shipping charges and PIN zones concisely in Assamese & English.'
          : 'Share our store contact and support details concisely in Assamese & English.';
      const aiRes = await generateStoreAssistantReply([{ role: 'user', text: topicPrompt }], 'as');
      replyText = aiRes.reply || (await fetchLiveStoreContext()).slice(0, 3500);
    } else {
      const aiRes = await generateStoreAssistantReply(
        [{ role: 'user', text: text.slice(0, 1000) }],
        'as'
      );
      replyText =
        aiRes.reply ||
        'ব্লুমুন ক্ৰিষ্টেল ষ্ট’ৰলৈ বাৰ্তা পঠিওৱাৰ বাবে ধন্যবাদ। আপোনাৰ প্ৰশ্নটো আমাৰ দলে লাভ কৰিছে — অতি সোনকালে উত্তৰ দিয়া হ’ব।';
    }

    await sendTelegramMessage(chatId, replyText);

    if (adminChatId && String(chatId) !== String(adminChatId)) {
      await sendTelegramMessage(
        adminChatId,
        [
          `🤖 Telegram Bot Customer Message (${TELEGRAM_BOT_USERNAME})`,
          `From: ${senderName} ${senderHandle} (Chat ID: ${chatId})`,
          `Question: ${text.slice(0, 800)}`,
          `Auto-Reply Sent: ${replyText.slice(0, 600)}`,
        ].join('\n')
      );
    }

    return res.json({ ok: true });
  });

  // Admin-only: verify bot connection & send test alert
  app.post('/api/telegram/test', rateLimit(10, 60_000), verifySameOrigin, async (req: Request, res: Response) => {
    const authCheck = await verifyAdminBearerToken(req);
    if (!authCheck.ok) {
      return res.status(401).json({ error: 'Verified admin authentication required.' });
    }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (!token || !adminChatId) {
      return res.status(503).json({
        error: 'TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID must be set in Settings > Secrets.',
      });
    }
    try {
      const meRes = await fetch(`https://api.telegram.org/bot${token}/getMe`);
      const meJson = (await meRes.json()) as {
        ok?: boolean;
        result?: { username?: string };
        description?: string;
      };
      if (!meRes.ok || !meJson.ok) {
        return res.status(502).json({ error: meJson.description || 'Invalid Telegram bot token.' });
      }
      const sendRes = await sendTelegramMessage(
        adminChatId,
        `✅ Bluemoon Crystal Healing Store connected to @${meJson.result?.username || TELEGRAM_BOT_USERNAME}. Admin alerts are active.`
      );
      if (!sendRes.ok) {
        return res.status(502).json({ error: sendRes.error });
      }
      return res.json({
        ok: true,
        botUsername: meJson.result?.username || TELEGRAM_BOT_USERNAME,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Telegram connection test failed.',
      });
    }
  });

  // Admin-only: register Telegram webhook pointing to this deployed server
  app.post(
    '/api/telegram/setup-webhook',
    rateLimit(10, 60_000),
    verifySameOrigin,
    async (req: Request, res: Response) => {
      const authCheck = await verifyAdminBearerToken(req);
      if (!authCheck.ok) {
        return res.status(401).json({ error: 'Verified admin authentication required.' });
      }
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) {
        return res.status(503).json({
          error: 'TELEGRAM_BOT_TOKEN must be configured in Settings > Secrets.',
        });
      }
      const baseUrl =
        process.env.APP_URL ||
        `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;
      const webhookUrl = `${baseUrl.replace(/\/$/, '')}/api/telegram/webhook`;
      const bodyPayload: Record<string, string> = { url: webhookUrl };
      if (process.env.TELEGRAM_WEBHOOK_SECRET) {
        bodyPayload.secret_token = process.env.TELEGRAM_WEBHOOK_SECRET;
      }
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        const tgJson = (await tgRes.json()) as { ok?: boolean; description?: string };
        if (!tgRes.ok || !tgJson.ok) {
          return res.status(502).json({ error: tgJson.description || 'Failed to set Telegram webhook.' });
        }
        return res.json({ ok: true, webhookUrl, description: tgJson.description });
      } catch (err) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : 'Telegram setWebhook failed.',
        });
      }
    }
  );

  // SEO robots.txt & sitemap.xml
  app.get('/robots.txt', (_req, res) => {
    const baseUrl = `https://${PRIMARY_STORE_DOMAIN}`;
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /account\nDisallow: /checkout\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
  });

  app.get('/sitemap.xml', (_req, res) => {
    const baseUrl = `https://${PRIMARY_STORE_DOMAIN}`;
    const urls = [
      '/',
      '/shop',
      '/category/natural-crystals',
      '/category/gemstones',
      '/category/rudraksha',
      '/category/crystal-bracelets',
      '/category/mala-japa-beads',
      '/category/spiritual-accessories',
      '/about',
      '/contact',
      '/policies',
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(
        (u) =>
          `  <url>\n    <loc>${baseUrl}${u}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>${u === '/' ? '1.0' : '0.8'}</priority>\n  </url>`
      )
      .join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  // Mount Vite middleware in dev or serve dist in prod
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result?.code) {
          const patched = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket connection disabled */'
          );
          res.type('application/javascript').send(patched);
          return;
        }
      } catch {
        // Fall through to Vite middleware
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bluemoon Crystal Healing Store running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
