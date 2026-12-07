-- 005_seed_initial_data.sql

-- Numeric Standards
INSERT IGNORE INTO numeric_standards (id, name, description) VALUES
(1, 'Indian Standard',        'Amount format: 1,00,000.00'),
(2, 'International Standard', 'Amount format: 100,000.00');

-- Countries
INSERT IGNORE INTO countries (id, name, currency_symbol, iso_code, phone_code, flag_emoji, is_active, numeric_standard_id) VALUES
(12,  'Australia',            'AUD', 'AU', '+61',   '🇦🇺', 1, 2),
(28,  'Brazil',               'BRL', 'BR', '+55',   '🇧🇷', 1, 2),
(37,  'Canada',               'CAD', 'CA', '+1',    '🇨🇦', 1, 2),
(44,  'China',                'CNY', 'CN', '+86',   '🇨🇳', 1, 2),
(82,  'Germany',              'EUR', 'DE', '+49',   '🇩🇪', 1, 2),
(100, 'India',                'INR', 'IN', '+91',   '🇮🇳', 1, 1),
(107, 'Italy',                'EUR', 'IT', '+39',   '🇮🇹', 1, 2),
(149, 'Nepal',                'NPR', 'NP', '+977',  '🇳🇵', 1, 2),
(189, 'Singapore',            'SGD', 'SG', '+65',   '🇸🇬', 1, 2),
(195, 'South Africa',         'ZAR', 'ZA', '+27',   '🇿🇦', 1, 2),
(231, 'United States',        'USD', 'US', '+1',    '🇺🇸', 1, 2),
(232, 'United Arab Emirates', 'AED', 'AE', '+971',  '🇦🇪', 1, 2),
(233, 'United Kingdom',       'GBP', 'GB', '+44',   '🇬🇧', 1, 2);

-- Timezones
INSERT IGNORE INTO timezones (country_id, timezone_name, gmt_offset) VALUES
(100, 'Asia/Kolkata',     '+05:30'),
(149, 'Asia/Kathmandu',   '+05:45'),
(232, 'Asia/Dubai',       '+04:00'),
(231, 'America/New_York', '-04:00'),
(231, 'America/Chicago',  '-05:00'),
(231, 'America/Los_Angeles','-07:00'),
(233, 'Europe/London',    '+00:00'),
(82,  'Europe/Berlin',    '+01:00'),
(37,  'America/Toronto',  '-04:00'),
(12,  'Australia/Sydney', '+11:00');

-- Subscription Tiers
INSERT IGNORE INTO subscription_tiers (id, name, slug, scans, price_inr, price_usd, features, is_active) VALUES
(1, 'Free',            'free',           2,     0.00,    0.00,  '["2 AI Cheque Scans","Smart OCR Data Extraction","Due Date Reminders","Local Currency Formatting"]', 1),
(2, 'Starter',         'starter',        100,   99.00,   4.99,  '["100 AI Cheque Scans / 30 Days","Smart OCR & Vision AI Extraction","Email & WhatsApp Reminders","Encrypted Cloud Cheque Vault"]', 1),
(3, 'Business',        'business',       500,   299.00,  9.99,  '["500 AI Cheque Scans / 30 Days","Bulk Cheque Upload & Batch Processing","Client CRM & Multi-Bank Vault","Priority Email & WhatsApp Reminders"]', 1),
(4, 'Enterprise',      'enterprise',     1000,  499.00,  14.99, '["1,000 AI Cheque Scans / 30 Days","Bulk Cheque Upload & Batch Processing","Client CRM & Multi-Bank Vault","Dedicated Priority Support"]', 1),
(5, 'Bulk-2k',         'bulk_2k',        2000,  899.00,  24.99, '["2,000 AI Cheque Scans / 30 Days","High-Volume Bulk Upload & Batching","Client CRM & Multi-Bank Vault","Full Export & Reminder Automation"]', 1),
(6, 'Bulk-4k',         'bulk_4k',        4000,  1599.00, 44.99, '["4,000 AI Cheque Scans / 30 Days","High-Volume Bulk Upload & Batching","Client CRM & Multi-Bank Vault","Full Export & Reminder Automation"]', 1),
(7, 'Unlimited-Lite',  'unlimited_lite', 5000,  1899.00, 54.99, '["5,000 AI Cheque Scans / 30 Days","Enterprise Bulk Upload & Batching","Client CRM & Multi-Bank Vault","Full Export, Reminders & VIP Support"]', 1);

-- System Configs
INSERT IGNORE INTO system_configs (config_key, config_value, description) VALUES
('maintenance_mode',  '0',        'Set to 1 to block all non-essential API requests'),
('app_version_min',   '1.0.0',    'Minimum supported mobile app version'),
('INTELLIGENCE_MODE', 'AI_FIRST', 'Pipeline mode: AI_FIRST or LOCAL_FIRST');

-- Global Banks
INSERT IGNORE INTO global_banks (name) VALUES
('State Bank of India'), ('HDFC Bank'), ('ICICI Bank'), ('Axis Bank'),
('Punjab National Bank'), ('Bank of Baroda'), ('Canara Bank'), ('Union Bank of India'),
('Kotak Mahindra Bank'), ('IndusInd Bank'), ('Yes Bank'), ('IDFC First Bank'),
('Federal Bank'), ('Standard Chartered');

-- Default Admin Profile (Password: admin123)
INSERT IGNORE INTO profiles (id, email, password_hash, full_name, country, phone_number, plan, role, is_active, is_verified) VALUES
('7b562283-db8a-44fe-b980-1a891193d6e1', 'admin@chequemate.com', '$2b$10$eR/v7eG2hQvCfqdC6W9uBOD3DkP74l7d079dJd10FwV131n9sZzB2', 'ChequeMate Admin', 'India', '9999999999', 'Enterprise', 'admin', 1, 1);
