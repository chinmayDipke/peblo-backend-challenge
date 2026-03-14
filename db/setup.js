const Database = require('better-sqlite3');
const path = require('path');

// This will create a file named 'peblo.db' in the root of your project
const dbPath = path.join(__dirname, '../peblo.db');
const db = new Database(dbPath, { verbose: console.log });

console.log('Initializing database...');

// Create the tables
db.exec(`
  -- 1. Table to store uploaded PDF files
  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- 2. Table to store the extracted paragraphs/chunks from the PDFs
  CREATE TABLE IF NOT EXISTS chunks (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    content TEXT NOT NULL,
    FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
  );

  -- 3. Table to store the AI-generated quiz questions
  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    chunk_id TEXT NOT NULL,
    type TEXT NOT NULL, -- 'MCQ', 'True/False', 'Fill in the blank'
    difficulty TEXT NOT NULL, -- 'easy', 'medium', 'hard'
    question_text TEXT NOT NULL,
    options TEXT, -- JSON stringified array for MCQ options
    correct_answer TEXT NOT NULL,
    FOREIGN KEY (chunk_id) REFERENCES chunks(id) ON DELETE CASCADE
  );

  -- 4. Table to track individual students and their current difficulty level
  CREATE TABLE IF NOT EXISTS student_profiles (
    student_id TEXT PRIMARY KEY,
    current_difficulty TEXT DEFAULT 'easy'
  );

  -- 5. Table to record student answers for the adaptive logic
  CREATE TABLE IF NOT EXISTS student_answers (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    selected_answer TEXT NOT NULL,
    is_correct BOOLEAN NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES student_profiles(student_id),
    FOREIGN KEY (question_id) REFERENCES questions(id)
  );
`);

console.log('Database setup complete! Tables created successfully.');