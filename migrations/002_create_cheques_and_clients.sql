-- 002_create_cheques_and_clients.sql

-- Clients
CREATE TABLE IF NOT EXISTS clients (
    id             CHAR(36)     PRIMARY KEY,
    user_id        CHAR(36)     NOT NULL,
    name           VARCHAR(100) NOT NULL,
    company        VARCHAR(100),
    email          VARCHAR(100),
    phone          VARCHAR(20),
    account_number VARCHAR(50),
    address        TEXT,
    vat_no         VARCHAR(50),
    pan_no         VARCHAR(50),
    created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Cheque Batches
CREATE TABLE IF NOT EXISTS cheque_batches (
    id           CHAR(36)     PRIMARY KEY,
    user_id      CHAR(36)     NOT NULL,
    batch_name   VARCHAR(100) NOT NULL,
    total_amount DECIMAL(15,2) DEFAULT 0.00,
    cheque_count INT          DEFAULT 0,
    created_at   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Cheques
CREATE TABLE IF NOT EXISTS cheques (
    id                   CHAR(36)      PRIMARY KEY,
    user_id              CHAR(36)      NOT NULL,
    client_id            CHAR(36),
    batch_id             CHAR(36)      NULL,
    bank_id              INT           NULL,
    amount               DECIMAL(15,2) NOT NULL,
    payee_name           VARCHAR(255)  NOT NULL,
    cheque_number        VARCHAR(50),
    issue_date           DATE,
    due_date             DATE,
    bank_name            VARCHAR(255),
    bank_address         TEXT,
    account_number       VARCHAR(50),
    ifsc_code            VARCHAR(20),
    micr_code            VARCHAR(20),
    cycle_number         INT           DEFAULT 1,
    total_cycles         INT           DEFAULT 1,
    status               ENUM('pending','cleared','bounced','cancelled') DEFAULT 'pending',
    reminders_enabled    TINYINT(1)    DEFAULT 1,
    ocr_meta             JSON,
    image_url            TEXT,
    image_hash           VARCHAR(64),
    reminder_days_before INT           DEFAULT 2,
    reminder_time        TIME          DEFAULT '09:00:00',
    created_at           TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_user`   (`user_id`),
    KEY `idx_client` (`client_id`),
    KEY `idx_status` (`status`),
    KEY `idx_due`    (`due_date`),
    FOREIGN KEY (user_id)   REFERENCES profiles(id)       ON DELETE CASCADE,
    FOREIGN KEY (client_id) REFERENCES clients(id)        ON DELETE SET NULL,
    FOREIGN KEY (batch_id)  REFERENCES cheque_batches(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Reminders
CREATE TABLE IF NOT EXISTS reminders (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    cheque_id    CHAR(36)     NOT NULL,
    user_id      CHAR(36)     NOT NULL,
    scheduled_at DATETIME     NOT NULL,
    type         ENUM('whatsapp','sms','email','push') DEFAULT 'whatsapp',
    status       ENUM('pending','sent','failed')       DEFAULT 'pending',
    sent_at      DATETIME,
    error_msg    TEXT,
    created_at   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id)  ON DELETE CASCADE,
    FOREIGN KEY (user_id)   REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Support Tickets
CREATE TABLE IF NOT EXISTS support_tickets (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    user_id    CHAR(36)     NOT NULL,
    subject    VARCHAR(255) NOT NULL,
    message    TEXT         NOT NULL,
    status     ENUM('open','in_progress','resolved','closed') DEFAULT 'open',
    priority   ENUM('low','medium','high','urgent')           DEFAULT 'medium',
    reply      TEXT,
    created_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
