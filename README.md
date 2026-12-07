# ChequeMate Enterprise API Server (v1.0.0 — Hardened v34)

Complete **ChequeMate Enterprise Financial Backend API** built on **Node.js 20+ / Express 5 / MySQL 8+**, implementing all 12 operational flows, 14 API endpoint suites, AES-128 cryptography, Tiered Gemini 2.5 Vision + Local Tesseract OCR, Razorpay subscriptions, Bikram Sambat (BS) <-> Gregorian (AD) date conversion, bank-grade vector PDF receipts, and automated background crons.

---

## 🚀 Running the Server

```bash
# Development (auto-reload)
npm run dev

# Production
npm start

# Production with PM2 Cluster Mode
pm2 start server.js --name "cheque-mate-api" -i max --watch=false
```

Server URL: **http://localhost:5000**

---

## 🗄️ Database & Self-Healing Migrations

On boot, `services/selfHealMigration.js` automatically stabilizes columns, widens encrypted PII columns to `VARCHAR(255)`, seeds all 7 SaaS subscription tiers, and ensures encrypted system configurations.

Manual migration commands:
- `npm run migrate` — Apply pending SQL migrations
- `npm run migrate:status` — View migration status
- `npm run migrate:fresh` — Rebuild database from scratch

Default Admin Credentials:
- **Email:** `admin@chequemate.com`
- **Password:** `admin123`

---

## 📡 Complete 14 API Endpoint Suites (`/api`)

| Suite | Base Path | Key Endpoints |
| :--- | :--- | :--- |
| **Diagnostics** | `/api` | `GET /health`, `GET /ping` |
| **1. Authentication** | `/api/auth` | `POST /send-otp`, `POST /verify-otp`, `POST /complete-setup`, `POST /login`, `GET /me`, `PUT /update-profile`, `POST /change-password`, `PUT /fcm-token` |
| **2. Cheques & AI Vision** | `/api/cheques` | `POST /scan`, `POST /upload`, `POST /`, `GET /`, `GET /stats`, `GET /recent`, `GET /export`, `GET /:id`, `PUT /:id`, `PATCH /:id/status`, `GET /:id/image`, `GET /:id/pdf`, `DELETE /:id` |
| **3. Billing & Razorpay** | `/api/billing` | `GET /plans`, `GET /config`, `POST /create-order`, `POST /subscribe`, `POST /verify-payment`, `GET /subscription` |
| **4. Client CRM** | `/api/clients` | `GET /`, `POST /`, `GET /:id`, `PUT /:id`, `DELETE /:id` |
| **5. Banking Vault** | `/api/banks` | `GET /global`, `GET /my`, `POST /my`, `PUT /my/:id`, `DELETE /my/:id` |
| **6. Batches** | `/api/batches` | `GET /`, `POST /`, `GET /:id`, `POST /:id/finalize` |
| **7. Bulk Upload** | `/api/bulk` | `POST /upload` *(Business tier & above)* |
| **8. Localization Utils** | `/api/utils` | `POST /date-convert` *(AD <-> BS)*, `POST /format-amount` *(Indian / International)* |
| **9. Countries** | `/api/countries` | `GET /` |
| **10. Reminders** | `/api/reminders` | `GET /`, `POST /:chequeId/reschedule`, `DELETE /:id` |
| **11. Support Tickets** | `/api/support` | `GET /tickets`, `POST /tickets` |
| **12. Legal & Compliance** | `/api/legal` | `GET /:type`, `POST /accept` |
| **13. Admin Operations** | `/api/admin` | `GET /stats`, `GET /online-stats`, `GET /revenue-history`, `GET /ad-revenue`, `GET /activity`, `GET /users`, `GET /users/:id`, `PATCH /users/:id/toggle-status`, `POST /users/:id/reset-password`, `GET /configs`, `POST /configs`, `GET /plans`, `POST /plans/:id/toggle`, `GET /support-tickets`, `POST /support-tickets/:id/reply`, `GET /telemetry/*`, `GET /cheques/export` |
