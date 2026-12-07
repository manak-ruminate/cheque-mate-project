-- 003_create_banks_and_audit.sql

-- Global Banks
CREATE TABLE IF NOT EXISTS global_banks (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    name       VARCHAR(255) NOT NULL UNIQUE,
    logo_url   TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- User Bank Accounts
CREATE TABLE IF NOT EXISTS user_banks (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    user_id        CHAR(36)     NOT NULL,
    bank_id        INT          NULL,
    account_type   ENUM('savings','current','other') DEFAULT 'savings',
    account_number VARCHAR(100) NOT NULL,
    ifsc_code      VARCHAR(20)  NOT NULL,
    branch_name    VARCHAR(255),
    is_default     TINYINT(1)   DEFAULT 0,
    created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (bank_id) REFERENCES global_banks(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Admin Audit Logs
CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    admin_id    CHAR(36)    NOT NULL,
    action_type VARCHAR(50) NOT NULL,
    target_id   VARCHAR(50),
    details     JSON,
    ip_address  VARCHAR(45),
    created_at  TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_action` (`action_type`),
    KEY `idx_admin`  (`admin_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Revenue Snapshots
CREATE TABLE IF NOT EXISTS revenue_snapshots (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    snapshot_date DATE           UNIQUE NOT NULL,
    gross_revenue DECIMAL(15,2)  DEFAULT 0.00,
    gemini_cost   DECIMAL(15,2)  DEFAULT 0.00,
    wa_cost       DECIMAL(15,2)  DEFAULT 0.00,
    infra_cost    DECIMAL(15,2)  DEFAULT 0.00,
    net_profit    DECIMAL(15,2)  DEFAULT 0.00
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Ad Revenue
CREATE TABLE IF NOT EXISTS ad_revenue (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    date        DATE           UNIQUE,
    impressions INT            DEFAULT 0,
    clicks      INT            DEFAULT 0,
    ctr         DECIMAL(5,2)   DEFAULT 0.00,
    earnings    DECIMAL(15,4)  DEFAULT 0.0000,
    provider    ENUM('google_admob','unity_ads','meta_audience') DEFAULT 'google_admob',
    created_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Web Sessions
CREATE TABLE IF NOT EXISTS web_sessions (
    id            CHAR(36)     PRIMARY KEY,
    visitor_id    CHAR(36),
    session_start TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    session_end   TIMESTAMP    NULL DEFAULT NULL,
    user_agent    TEXT,
    ip_address    VARCHAR(45),
    referrer      TEXT,
    landing_page  VARCHAR(255)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- OTP Verifications
CREATE TABLE IF NOT EXISTS otp_verifications (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    identifier VARCHAR(255) NOT NULL,
    otp_code   VARCHAR(10)  NOT NULL,
    expires_at DATETIME     NOT NULL,
    is_used    TINYINT(1)   DEFAULT 0,
    created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_lookup` (`identifier`, `otp_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
