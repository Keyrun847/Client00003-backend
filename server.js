require('dotenv').config();

const express    = require('express');
const cors       = require('cors');
const axios      = require('axios');
const nodemailer = require('nodemailer');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ── Persistent HTTP agent for keep-alive connections to RezLive ──
const http  = require('http');
const https = require('https');
const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 10 });

const REZLIVE_BASE    = 'http://test.xmlhub.com/testpanel.php/action';
const REZLIVE_API_KEY = process.env.REZLIVE_API_KEY || '0d2ff0755b3d213aa0423608eb68fdd4';

// ── RezLive Proxy ────────────────────────────────────────────────
app.post('/api/rezlive/:action', async (req, res) => {
  const { action } = req.params;
  const xmlValue   = req.body?.XML || req.body?.xml;

  if (!xmlValue) {
    console.error('[RezLive] Missing XML body. Keys:', Object.keys(req.body || {}));
    return res.status(400).json({ error: 'Missing XML body field' });
  }

  const targetUrl = `${REZLIVE_BASE}/${action}`;
  const startTime = Date.now();
  console.log(`[RezLive] → ${action}  (${xmlValue.length} chars)`);

  try {
    const params = new URLSearchParams();
    params.append('XML', xmlValue);

    const response = await axios.post(targetUrl, params, {
      httpAgent: keepAliveAgent,
      headers: {
        'Content-Type':   'application/x-www-form-urlencoded',
        'x-api-key':      REZLIVE_API_KEY,
        'Accept-Encoding':'gzip, deflate',
        'Connection':     'keep-alive',
      },
      timeout:    60000,   // 60s — test API can be slow
      decompress: true,
      maxContentLength: 50 * 1024 * 1024,  // 50MB max response
    });

    const elapsed = Date.now() - startTime;
    console.log(`[RezLive] ← ${action}  ${elapsed}ms  status=${response.status}`);

    res.set('Content-Type', 'text/xml; charset=utf-8');
    res.send(response.data);

  } catch (err) {
    const elapsed  = Date.now() - startTime;
    const status   = err.response?.status;
    const details  = err.response?.data ?? err.message;
    console.error(`[RezLive] ERROR ${action} (${elapsed}ms):`, status, String(details).slice(0, 200));
    res.status(502).json({ error: `${action} failed: ${err.message}` });
  }
});

// ── Email Sender ─────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  host:   process.env.SMTP_HOST || 'smtp.gmail.com',
  port:   parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
});

app.post('/api/send-booking-email', async (req, res) => {
  const { to, subject, html, booking } = req.body;
  if (!subject || !html) return res.status(400).json({ error: 'Missing subject or html' });

  try {
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM || '"UTS Bookings" <bookings@universaltravelstudio.com>',
      to:   Array.isArray(to) ? to.join(', ') : to,
      subject,
      html,
      text: `Booking Ref: ${booking?.bookingCode || booking?.agentRefNo} | ${booking?.hotel?.name}`,
    });
    console.log('[Email] Sent:', info.messageId);
    res.json({ success: true, messageId: info.messageId });
  } catch (err) {
    console.error('[Email] ERROR:', err.message);
    res.status(500).json({ error: `Email failed: ${err.message}` });
  }
});

// ── Health check ─────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`\n🌍 UTS Backend → http://localhost:${PORT}`);
  console.log(`   POST /api/rezlive/:action`);
  console.log(`   POST /api/send-booking-email`);
  console.log(`   GET  /api/health\n`);
});
