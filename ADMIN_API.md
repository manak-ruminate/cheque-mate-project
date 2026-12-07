# Admin API Documentation (`admin/routes/adminRoutes.js`)

Dedicated reference for the renamed admin endpoints defined in `admin/routes/adminRoutes.js` and handled by `admin/controllers/adminController.js`.

- **Base Path:** `/api/admin`
- **Authentication:** `Authorization: Bearer <jwt_token>` (`401` if missing or invalid)
- **Authorization:** Requires `req.user.role === 'admin'` (`403` `{ "success": false, "message": "Forbidden. Admin privileges required." }` otherwise)
- **Encryption (Optional):**
  - Request bodies (`POST`/`PUT`) accept `{ "encData": "<ciphertext>" }` or `{ "enc_data": "<ciphertext>" }`.
  - Send header `x-client-encrypted: true` to receive `{ "success": true, "encData": "<ciphertext>" }`.

---

## Endpoints Overview

| Method | Endpoint | Controller Method | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/dashboard` | `dashboard` | Executive KPI and revenue summary |
| `GET` | `/api/admin/live-sessions` | `getLiveSessions` | Active users, sessions, load, and uptime |
| `GET` | `/api/admin/revenue-trends` | `getRevenueTrends` | 30-day revenue & profit history |
| `GET` | `/api/admin/activity-feed` | `getActivityFeed` | Paginated recent cheques feed |
| `GET` | `/api/admin/tickets` | `listTickets` | Paginated support tickets list |
| `POST` | `/api/admin/tickets/:id/respond` | `respondToTicket` | Reply to and update a support ticket |
| `GET` | `/api/admin/settings` | `listSettings` | List system configurations (secrets masked) |
| `POST` | `/api/admin/settings` | `saveSetting` | Create or update a system configuration |
| `POST` | `/api/admin/tiers` | `addTier` | Create a new subscription tier |
| `PUT` | `/api/admin/tiers/:id` | `editTier` | Update an existing subscription tier |
| `POST` | `/api/admin/tiers/:id/status` | `switchTierStatus` | Enable/disable or toggle a tier status |
| `GET` | `/api/admin/metrics/subscriptions` | `getSubscriptionMetrics` | Latest 50 subscription telemetry records |
| `GET` | `/api/admin/metrics/latest-order` | `getLatestOrderMetric` | Most recent subscription purchase |

---

## 1. Dashboard KPIs

### `GET /api/admin/dashboard`
Returns platform-wide user, cheque, revenue, and ticket metrics.

**Response (`200 OK`):**
```json
{
  "success": true,
  "total_revenue": 0,
  "total_profit": 0,
  "total_users": 0,
  "total_cheques": 0,
  "currency_symbol": "₹",
  "totalUsers": 0,
  "activeDailyUsers": 0,
  "totalCheques": 0,
  "totalVolume": 0,
  "grossRevenue": 0,
  "netProfit": 0,
  "currencySymbol": "INR",
  "pendingTickets": 0,
  "systemHealth": "optimal"
}
```

**Error (`500`):**
```json
{
  "success": false,
  "error": "Failed to fetch admin stats",
  "message": "..."
}
```

---

## 2. Live Sessions

### `GET /api/admin/live-sessions`
Returns active user counts, open web sessions, and process uptime.

**Response (`200 OK`):**
```json
{
  "total": 1,
  "loggedIn": 0,
  "guests": 0,
  "onlineUsers": 1,
  "activeSessions": 0,
  "serverLoad": "2%",
  "uptime": "120s"
}
```

**Error (`500`):**
```json
{
  "success": false,
  "error": "..."
}
```

---

## 3. Revenue Trends

### `GET /api/admin/revenue-trends`
Returns up to 30 revenue snapshot records ordered by `snapshot_date ASC` (falls back to `subscriptions` daily totals if `revenue_snapshots` is empty; returns `[]` on query error).

**Response (`200 OK`):**
```json
[
  {
    "snapshot_date": "2026-12-07",
    "gross_revenue": 0,
    "net_profit": 0,
    "revenue": 0
  }
]
```

---

## 4. Activity Feed

### `GET /api/admin/activity-feed`
Returns paginated cheque activity joined with user profiles. Payee names are decrypted automatically.

**Query Parameters:**
- `page` (integer, optional, default `1`, min `1`)
- `limit` (integer, optional, default `10`, min `1`, max `100`)

**Response (`200 OK`):**
```json
{
  "items": [
    {
      "id": "1",
      "payee_name": "Payee Name",
      "user_name": "User Name",
      "bank_name": "CENTRAL_NODE",
      "amount": 5000,
      "status": "pending",
      "created_at": "2026-12-07T00:00:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "totalPages": 1
}
```

---

## 5. Support Tickets

### `GET /api/admin/tickets`
Returns paginated support tickets joined with user profile info.

**Query Parameters:**
- `page` (integer, optional, default `1`, min `1`)
- `limit` (integer, optional, default `10`, min `1`, max `100`)

**Response (`200 OK`):**
```json
{
  "items": [
    {
      "id": "1",
      "user_name": "Client User",
      "reply": null,
      "status": "open"
    }
  ],
  "total": 1,
  "page": 1,
  "totalPages": 1
}
```

---

### `POST /api/admin/tickets/:id/respond`
Submits an admin reply to a support ticket, updates its status, and records an audit log entry (`REPLY_SUPPORT_TICKET`).

**Path Parameters:**
- `id` — Support ticket ID

**Request Body:**
```json
{
  "message": "Your issue has been resolved.",
  "status": "resolved"
}
```
- `message` or `reply` (string, optional, defaults to `""`)
- `status` (optional, allowed: `open`, `in_progress`, `resolved`, `closed`; defaults to `resolved`)

**Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Reply sent successfully"
}
```

**Errors:**
- `404` `{ "success": false, "error": "Support ticket not found" }`
- `500` `{ "success": false, "error": "..." }`

---

## 6. System Settings

### `GET /api/admin/settings`
Returns all system configurations with sensitive values masked (returns `[]` on error).

**Response (`200 OK`):**
```json
[
  {
    "config_key": "maintenance_mode",
    "config_value": "false",
    "key": "maintenance_mode",
    "value": "false"
  }
]
```

---

### `POST /api/admin/settings`
Creates or updates a system configuration and records an audit log (`UPDATE_SYSTEM_CONFIG`).

**Request Body:**
```json
{
  "key": "maintenance_mode",
  "value": "false",
  "description": "Toggle maintenance mode"
}
```
- `config_key` or `key` (string, **required**)
- `config_value` or `value` (any)
- `description` (string, optional, default `null`)

**Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Configuration saved",
  "key": "maintenance_mode",
  "config_key": "maintenance_mode"
}
```

**Errors:**
- `400` `{ "success": false, "error": "key (or config_key) is required" }`
- `500` `{ "success": false, "error": "..." }`

---

## 7. Subscription Tiers

### `POST /api/admin/tiers`
Creates a new subscription tier in `subscription_tiers` and records an audit log (`CREATE_PLAN`).

**Request Body:**
```json
{
  "name": "Pro Plan",
  "slug": "pro_plan",
  "scans": 500,
  "price_inr": 999,
  "price_usd": 12,
  "features": ["Bulk Upload", "Priority Support"],
  "is_active": true
}
```
- `name` (string, **required**)
- `slug` (string, **required**, normalized to lowercase with `_`)
- `scans`, `price_inr`, `price_usd` (numbers, optional, default `0`)
- `features` (array, optional, default `[]`)
- `is_active` (boolean, optional, default `true`)

**Response (`201 Created`):**
```json
{
  "success": true,
  "plan": {
    "id": 1,
    "name": "Pro Plan",
    "slug": "pro_plan",
    "scans": 500,
    "price_inr": 999,
    "price_usd": 12,
    "is_active": 1
  }
}
```

**Errors:**
- `400` `{ "success": false, "error": "name and slug are required" }`
- `409` `{ "success": false, "error": "Plan slug already exists" }`
- `500` `{ "success": false, "error": "..." }`

---

### `PUT /api/admin/tiers/:id`
Updates one or more fields of an existing subscription tier and records an audit log (`UPDATE_PLAN`).

**Path Parameters:**
- `id` — Subscription tier ID

**Request Body** *(at least one field required)*:
```json
{
  "name": "Pro Plus",
  "scans": 1000,
  "price_inr": 1499,
  "price_usd": 18,
  "features": ["Bulk Upload"],
  "is_active": true
}
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "plan": {
    "id": 1,
    "name": "Pro Plus",
    "scans": 1000,
    "price_inr": 1499,
    "price_usd": 18,
    "is_active": 1
  }
}
```

**Errors:**
- `400` `{ "success": false, "error": "No fields provided for plan update" }`
- `404` `{ "success": false, "error": "Plan not found" }`
- `500` `{ "success": false, "error": "..." }`

---

### `POST /api/admin/tiers/:id/status`
Sets or toggles `is_active` for a subscription tier and records an audit log (`TOGGLE_PLAN`).

**Path Parameters:**
- `id` — Subscription tier ID

**Request Body (optional):**
```json
{
  "is_active": false
}
```
If `is_active` is omitted, the current status is inverted.

**Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Plan status updated",
  "is_active": false
}
```

**Errors:**
- `404` `{ "success": false, "error": "Plan not found" }`
- `500` `{ "success": false, "error": "..." }`

---

## 8. Metrics

### `GET /api/admin/metrics/subscriptions`
Returns up to 50 recent subscription telemetry records joined with `profiles` and `subscription_tiers` (returns `[]` on error).

**Response (`200 OK`):**
```json
[
  {
    "id": 1,
    "user_id": 1,
    "user_name": "Subscriber",
    "user_email": "user@example.com",
    "plan": "standard",
    "plan_type": "standard",
    "scans_left": 50,
    "scans_total": 100,
    "expiry_date": "2026-12-31T00:00:00.000Z",
    "razorpay_payment_id": "pay_123456",
    "amount": 499,
    "status": "active"
  }
]
```

---

### `GET /api/admin/metrics/latest-order`
Returns the latest subscription purchase joined with user profile info, or `null` if no records exist or on error.

**Response (`200 OK`):**
```json
{
  "id": 1,
  "user_id": 1,
  "plan_type": "standard",
  "amount": 499,
  "user_name": "Subscriber",
  "created_at": "2026-12-07T00:00:00.000Z"
}
```
