# Peblo AI: Mini Content Ingestion & Adaptive Quiz Engine

A prototype backend system that ingests educational PDF content, extracts and chunks the text, uses Google Gemini AI to generate structured quiz questions, and serves them via an adaptive API.

## 🏗 System Architecture

This project is built with a focus on clean data pipelines and traceability. 

1. **Content Ingestion:** PDFs are uploaded via `multer`. The official Mozilla `pdfjs-dist` engine extracts the text (handling modern XRef streams robustly). The text is cleaned and broken into manageable chunks.
2. **Structured Storage:** A relational `better-sqlite3` database stores the lineage of data: `Sources` -> `Chunks` -> `Questions` -> `Student Answers`.
3. **Quiz Generation:** Text chunks are sent to `gemini-2.5-flash` with strict prompting to return structured JSON arrays containing diverse question types (MCQ, True/False, Fill-in-the-blank) mapped to specific difficulty levels.
4. **Adaptive Logic:** When a student submits an answer, the system validates it and dynamically adjusts their global difficulty profile (e.g., two correct answers promote a student from 'easy' to 'medium').

## 🛠 Tech Stack
* **Backend:** Node.js, Express
* **Database:** SQLite (`better-sqlite3`)
* **AI Integration:** Google Gemini (`@google/generative-ai`)
* **File Processing:** `multer`, `pdfjs-dist`

## 🚀 Setup Instructions

### 1. Prerequisites
Ensure you have [Node.js](https://nodejs.org/) installed on your machine.

### 2. Install Dependencies
Clone the repository and install the required packages:
\`\`\`bash
npm install
\`\`\`

### 3. Configure Environment Variables
Copy the example environment file and add your actual API key:
\`\`\`bash
cp .env.example .env
\`\`\`
Open the `.env` file and insert your Google Gemini API key:
\`\`\`env
PORT=3000
GEMINI_API_KEY=api_key
\`\`\`

### 4. Initialize the Database
Run the setup script to generate the `peblo.db` SQLite file and create all necessary relational tables:
\`\`\`bash
npm run init-db
\`\`\`

### 5. Run the Server
Start the development server:
\`\`\`bash
npm run dev
\`\`\`
The server will be running at `http://localhost:3000`.

---

## 🧪 Testing the API Endpoints

You can test this pipeline using Postman, Insomnia, or cURL.

### 1. Ingest a PDF
Extracts text from a PDF and chunks it into the database.
* **URL:** `POST /ingest`
* **Body (form-data):**
  * `file`: [Select a PDF file]
* **Returns:** A `source_id` which you will need for the next step.

### 2. Generate Quiz Questions
Uses AI to generate questions from the ingested text.
* **URL:** `POST /generate-quiz`
* **Body (JSON):**
\`\`\`json
{
    "source_id": "ID_GENERATED_IN_Ingestion_Used_Here"
}
\`\`\`

### 3. Retrieve the Quiz
Fetches the generated questions (correct answers are hidden from the payload).
* **URL:** `GET /quiz`
* **Query Params (Optional):** `?difficulty=easy`

### 4. Submit Student Answer
Evaluates the answer, logs the attempt, and updates the student's adaptive difficulty profile.
* **URL:** `POST /submit-answer`
* **Body (JSON):**
\`\`\`json
{
    "student_id": "STUDENT_001",
    "question_id": "Q_your_question_id_here",
    "selected_answer": "Circle"
}
\`\`\`

---