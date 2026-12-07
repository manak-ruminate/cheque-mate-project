-- 001_create_core_tables.sql

-- Numeric Standards
CREATE TABLE IF NOT EXISTS numeric_standards (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(50)  NOT NULL,
    description VARCHAR(255),
    UNIQUE KEY `uq_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Countries
CREATE TABLE IF NOT EXISTS countries (
    id                  INT AUTO_INCREMENT PRIMARY KEY,
    name                VARCHAR(100) NOT NULL,
    currency_symbol     VARCHAR(10)  DEFAULT NULL,
    iso_code            VARCHAR(10)  DEFAULT NULL,
    phone_code          VARCHAR(10)  NOT NULL,
    flag_emoji          VARCHAR(10)  DEFAULT NULL,
    is_active           TINYINT(1)   DEFAULT 1,
    numeric_standard_id INT          DEFAULT 2
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Timezones
CREATE TABLE IF NOT EXISTS timezones (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    country_id    INT          NOT NULL,
    timezone_name VARCHAR(100) NOT NULL,
    gmt_offset    VARCHAR(10)  DEFAULT NULL,
    FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Profiles / Users
CREATE TABLE IF NOT EXISTS profiles (
    id                      CHAR(36)     PRIMARY KEY,
    email                   VARCHAR(255) UNIQUE NOT NULL,
    password_hash           VARCHAR(255),
    full_name               VARCHAR(100),
    country                 VARCHAR(100),
    country_id              INT          NULL,
    timezone_id             INT          NULL,
    phone_number            VARCHAR(20),
    phone_code              VARCHAR(10),
    plan                    VARCHAR(50)  DEFAULT 'Starter',
    role                    VARCHAR(20)  DEFAULT 'user',
    is_active               TINYINT(1)   DEFAULT 1,
    is_verified             TINYINT(1)   DEFAULT 0,
    scans_used              INT          DEFAULT 0,
    fcm_token               TEXT,
    avatar_url              TEXT,
    metadata                JSON,
    created_at              TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY `idx_country`  (`country_id`),
    KEY `idx_timezone` (`timezone_id`),
    KEY `idx_role`     (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Subscription Tiers
CREATE TABLE IF NOT EXISTS subscription_tiers (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(50)    NOT NULL,
    slug        VARCHAR(50)    UNIQUE NOT NULL,
    scans       INT            NOT NULL,
    price_inr   DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
    price_usd   DECIMAL(10,2)  NOT NULL DEFAULT 0.00,
    is_active   TINYINT(1)     DEFAULT 1,
    created_at  TIMESTAMP      DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
    id                   INT AUTO_INCREMENT PRIMARY KEY,
    user_id              CHAR(36)      NOT NULL,
    tier_id              INT,
    plan_name            VARCHAR(50)   NOT NULL,
    price_paid           DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    currency             VARCHAR(5)    DEFAULT 'INR',
    scans_included       INT           NOT NULL,
    scans_remaining      INT           NOT NULL,
    valid_from           DATETIME      NOT NULL,
    valid_until          DATETIME      NOT NULL,
    status               ENUM('active','expired','cancelled') DEFAULT 'active',
    razorpay_payment_id  VARCHAR(100),
    razorpay_order_id    VARCHAR(100),
    created_at           TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (tier_id) REFERENCES subscription_tiers(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Legal Documents
CREATE TABLE IF NOT EXISTS legal_docs (
    id          CHAR(36)     PRIMARY KEY,
    type        ENUM('tos','privacy','refund') NOT NULL,
    version     VARCHAR(20)  NOT NULL,
    content_md  LONGTEXT     NOT NULL,
    is_active   TINYINT(1)   DEFAULT 1,
    created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- System Configs
CREATE TABLE IF NOT EXISTS system_configs (
    config_key   VARCHAR(100) PRIMARY KEY,
    config_value TEXT,
    description  TEXT,
    updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
