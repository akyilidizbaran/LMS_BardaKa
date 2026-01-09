-- 012_create_qbank_tables.sql
-- Question Bank tables for organizing reusable questions

-- Enable UUID extension if not already enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Categories for organizing questions
CREATE TABLE IF NOT EXISTS question_bank_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Case-insensitive unique constraint on category name
CREATE UNIQUE INDEX IF NOT EXISTS idx_qbank_categories_name_lower 
    ON question_bank_categories (LOWER(name));

-- Tags for cross-category labeling
CREATE TABLE IF NOT EXISTS question_bank_tags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Case-insensitive unique constraint on tag name
CREATE UNIQUE INDEX IF NOT EXISTS idx_qbank_tags_name_lower 
    ON question_bank_tags (LOWER(name));

-- Main questions table
-- type: 'mcq', 'true_false', 'fill_blank', 'matching', 'ordering' (extensible)
-- choices_json: e.g. [{"key": "a", "text": "Option A"}, {"key": "b", "text": "Option B"}]
-- answer_json: e.g. {"correctKey": "a"} for MCQ, or more complex for other types
CREATE TABLE IF NOT EXISTS question_bank_questions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category_id UUID REFERENCES question_bank_categories(id) ON DELETE SET NULL,
    type VARCHAR(50) NOT NULL DEFAULT 'mcq',
    prompt TEXT NOT NULL,
    choices_json JSONB,
    answer_json JSONB,
    explanation TEXT,
    difficulty VARCHAR(20) CHECK (difficulty IN ('easy', 'medium', 'hard')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Many-to-many: questions <-> tags
CREATE TABLE IF NOT EXISTS question_bank_question_tags (
    question_id UUID REFERENCES question_bank_questions(id) ON DELETE CASCADE,
    tag_id UUID REFERENCES question_bank_tags(id) ON DELETE CASCADE,
    PRIMARY KEY (question_id, tag_id)
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_qbank_questions_category ON question_bank_questions(category_id);
CREATE INDEX IF NOT EXISTS idx_qbank_questions_type ON question_bank_questions(type);
CREATE INDEX IF NOT EXISTS idx_qbank_questions_created_by ON question_bank_questions(created_by);
CREATE INDEX IF NOT EXISTS idx_qbank_question_tags_tag ON question_bank_question_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_qbank_questions_difficulty ON question_bank_questions(difficulty);
