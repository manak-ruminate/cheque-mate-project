-- 004_create_ai_and_intelligence.sql

-- Cheque OCR Results
CREATE TABLE IF NOT EXISTS cheque_ocr_results (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    cheque_id  CHAR(36) NOT NULL,
    raw_text   LONGTEXT,
    confidence DECIMAL(5,2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Cheque AI Results
CREATE TABLE IF NOT EXISTS cheque_ai_results (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    cheque_id  CHAR(36) NOT NULL,
    model_used VARCHAR(50),
    result_json JSON,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Cheque Corrections
CREATE TABLE IF NOT EXISTS cheque_corrections (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    cheque_id      CHAR(36) NOT NULL,
    field_name     VARCHAR(50),
    original_value TEXT,
    corrected_value TEXT,
    corrected_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Cheque Field Confidence
CREATE TABLE IF NOT EXISTS cheque_field_confidence (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    cheque_id  CHAR(36) NOT NULL,
    field_name VARCHAR(50),
    confidence DECIMAL(5,2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (cheque_id) REFERENCES cheques(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Training Samples
CREATE TABLE IF NOT EXISTS training_samples (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    sample_type VARCHAR(50),
    input_data  LONGTEXT,
    target_data LONGTEXT,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- User Acceptances
CREATE TABLE IF NOT EXISTS user_acceptances (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    user_id     CHAR(36) NOT NULL,
    doc_id      CHAR(36) NOT NULL,
    accepted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    ip_address  VARCHAR(45),
    FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (doc_id)  REFERENCES legal_docs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
