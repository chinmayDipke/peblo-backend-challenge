require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js'); //  Mozilla's official engine
const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Connect to the SQLite database
const dbPath = path.join(__dirname, 'peblo.db');
const db = new Database(dbPath);
const { GoogleGenerativeAI } = require('@google/generative-ai');
// Initialize Gemini with your API key
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
app.use(express.json());
const upload = multer({ dest: 'uploads/' }); 

// --- HELPER FUNCTION: Modern PDF Parsing with Mozilla's Engine ---
async function extractTextFromPDF(filePath) {
    // Read the file and convert it into a format PDF.js understands
    const buffer = fs.readFileSync(filePath);
    const data = new Uint8Array(buffer);
    
    // Load the document
    const loadingTask = pdfjsLib.getDocument({ 
        data: data,
        disableFontFace: true // Speeds up extraction by ignoring custom fonts
    });
    
    const pdfDocument = await loadingTask.promise;
    let fullText = "";
    
    // Loop through every page and pull the text out
    for (let i = 1; i <= pdfDocument.numPages; i++) {
        const page = await pdfDocument.getPage(i);
        const textContent = await page.getTextContent();
        
        // Combine all the text fragments on the page into sentences
        const pageText = textContent.items.map(item => item.str).join(" ");
        fullText += pageText + "\n\n";
    }
    
    return fullText;
}

// --- HELPER FUNCTION: Text Chunking ---
function chunkText(text) {
    const rawChunks = text.split(/\n\s*\n/);
    return rawChunks
        .map(chunk => chunk.trim().replace(/\s+/g, ' '))
        .filter(chunk => chunk.length > 50); 
}

// --- ENDPOINT: Content Ingestion ---
app.post('/ingest', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: "Please upload a PDF file." });
        }

        console.log("Extracting text using Mozilla PDF.js...");
        
        // 1. Extract text
        const rawText = await extractTextFromPDF(req.file.path);

        // 2. Delete the temporary file
        fs.unlinkSync(req.file.path);

        // 3. Break the text into chunks
        const chunks = chunkText(rawText);

        if (chunks.length === 0) {
            return res.status(400).json({ error: "Could not extract readable text." });
        }

        // 4. Generate a unique ID
        const sourceId = `SRC_${crypto.randomUUID()}`;

        // 5. Save to Database
        const insertSource = db.prepare('INSERT INTO sources (id, filename) VALUES (?, ?)');
        const insertChunk = db.prepare('INSERT INTO chunks (id, source_id, content) VALUES (?, ?, ?)');

        const transaction = db.transaction(() => {
            insertSource.run(sourceId, req.file.originalname);
            chunks.forEach((chunkContent, index) => {
                const chunkId = `${sourceId}_CH_${index + 1}`;
                insertChunk.run(chunkId, sourceId, chunkContent);
            });
        });

        transaction(); 

        res.status(200).json({
            message: "PDF ingested and chunked successfully!",
            source_id: sourceId,
            filename: req.file.originalname,
            total_chunks: chunks.length,
            sample_chunk: chunks[0] 
        });

    } catch (error) {
        // Ensure cleanup happens even if it fails
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        console.error("Ingestion Error:", error);
        res.status(500).json({ error: "Failed to process the PDF. " + error.message });
    }
});

// --- ENDPOINT: Quiz Generation ---
app.post('/generate-quiz', async (req, res) => {
    try {
        const { source_id } = req.body;

        if (!source_id) {
            return res.status(400).json({ error: "Please provide a source_id in the JSON body." });
        }

        // 1. Fetch the chunks for this source from the database
        const chunks = db.prepare('SELECT * FROM chunks WHERE source_id = ?').all(source_id);
        
        if (chunks.length === 0) {
            return res.status(404).json({ error: "No text chunks found for this source_id." });
        }

        // We will just process the first chunk for this assignment to keep responses fast
        const chunk = chunks[0]; 

        // 2. Initialize the Gemini Model
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

        // 3. Construct the Prompt (Forcing JSON output)
        const prompt = `
        You are an expert teacher creating a quiz based STRICTLY on the following text.
        
        TEXT:
        ${chunk.content}
        
        Generate exactly 3 questions:
        - 1 Multiple Choice Question (MCQ)
        - 1 True/False question
        - 1 Fill in the blank question
        
        Assign a difficulty of 'easy', 'medium', or 'hard' to each based on the concept.
        
        You MUST respond ONLY with a valid JSON array. Do not include markdown formatting, backticks, or any other text. 
        Use this exact schema:
        [
          {
            "question": "The question text",
            "type": "MCQ", 
            "options": ["Option A", "Option B", "Option C", "Option D"], 
            "answer": "The exact correct option string",
            "difficulty": "easy"
          }
        ]
        Note: For True/False, options should be ["True", "False"]. For Fill in the blank, options can be an empty array [].
        `;

        console.log("Asking Gemini to generate questions...");
        
        // 4. Call Gemini
        const result = await model.generateContent(prompt);
        const responseText = result.response.text();
        
        // 5. Clean the response (Gemini sometimes sneaks in ```json markdown blocks, we must strip them)
        const cleanJsonString = responseText.replace(/```json/gi, '').replace(/```/gi, '').trim();
        
        // Parse the string into an actual JavaScript array of objects
        const generatedQuestions = JSON.parse(cleanJsonString);

        // 6. Save the questions to the database
        const insertQuestion = db.prepare(`
            INSERT INTO questions (id, chunk_id, type, difficulty, question_text, options, correct_answer) 
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        
        const transaction = db.transaction(() => {
            for (const q of generatedQuestions) {
                const qId = `Q_${crypto.randomUUID()}`;
                insertQuestion.run(
                    qId, 
                    chunk.id, 
                    q.type, 
                    q.difficulty, 
                    q.question, 
                    JSON.stringify(q.options || []), 
                    q.answer
                );
            }
        });

        transaction();

        // 7. Return success
        res.status(200).json({
            message: "Quiz generated and saved successfully!",
            chunk_used: chunk.id,
            questions: generatedQuestions
        });

    } catch (error) {
        console.error("Generation Error:", error);
        res.status(500).json({ error: "Failed to generate quiz from AI." });
    }
});

// --- ENDPOINT: Quiz Retrieval ---
app.get('/quiz', (req, res) => {
    try {
        // Grab the difficulty query parameter if the user provided one
        const { difficulty } = req.query;
        
        // Base SQL query
        let query = 'SELECT * FROM questions';
        let params = [];

        // If they asked for a specific difficulty, update the query
        if (difficulty) {
            query += ' WHERE difficulty = ?';
            params.push(difficulty);
        }

        // Fetch the questions from the database
        const rawQuestions = db.prepare(query).all(...params);

        if (rawQuestions.length === 0) {
            return res.status(404).json({ message: "No questions found." });
        }

        // Format the output to hide the correct answer and parse the options JSON
        const safeQuestions = rawQuestions.map(q => ({
            question_id: q.id,
            type: q.type,
            difficulty: q.difficulty,
            question_text: q.question_text,
            // Convert the stringified array back into a real JavaScript array
            options: JSON.parse(q.options) 
        }));

        res.status(200).json({
            message: "Quizzes retrieved successfully!",
            total_questions: safeQuestions.length,
            data: safeQuestions
        });

    } catch (error) {
        console.error("Retrieval Error:", error);
        res.status(500).json({ error: "Failed to fetch quizzes." });
    }
});

// --- ENDPOINT: Student Answer Submission & Adaptive Difficulty ---
app.post('/submit-answer', (req, res) => {
    try {
        const { student_id, question_id, selected_answer } = req.body;

        if (!student_id || !question_id || !selected_answer) {
            return res.status(400).json({ error: "student_id, question_id, and selected_answer are required." });
        }

        // 1. Fetch the question to check the real correct answer
        const question = db.prepare('SELECT * FROM questions WHERE id = ?').get(question_id);
        
        if (!question) {
            return res.status(404).json({ error: "Question not found." });
        }

        // 2. Check if the answer is correct (case-insensitive to be safe)
        const isCorrect = (selected_answer.trim().toLowerCase() === question.correct_answer.trim().toLowerCase());

        // 3. Ensure the student profile exists (if this is their first time, create a profile starting at 'easy')
        db.prepare(`
            INSERT INTO student_profiles (student_id, current_difficulty) 
            VALUES (?, 'easy') 
            ON CONFLICT(student_id) DO NOTHING
        `).run(student_id);

        // Fetch their current profile
        const student = db.prepare('SELECT * FROM student_profiles WHERE student_id = ?').get(student_id);
        let newDifficulty = student.current_difficulty;

        // 4. THE ADAPTIVE LOGIC
        if (isCorrect) {
            // Reward correct answers by stepping up the difficulty
            if (newDifficulty === 'easy') newDifficulty = 'medium';
            else if (newDifficulty === 'medium') newDifficulty = 'hard';
        } else {
            // Provide grace on wrong answers by stepping down the difficulty
            if (newDifficulty === 'hard') newDifficulty = 'medium';
            else if (newDifficulty === 'medium') newDifficulty = 'easy';
        }

        // 5. Save the results and the profile update inside a single transaction
        const transaction = db.transaction(() => {
            // Update the student's difficulty profile
            db.prepare('UPDATE student_profiles SET current_difficulty = ? WHERE student_id = ?').run(newDifficulty, student_id);

            // Log the actual answer for analytics
            const answerId = `ANS_${crypto.randomUUID()}`;
            // SQLite doesn't have native booleans, so we save 1 for true and 0 for false
            db.prepare(`
                INSERT INTO student_answers (id, student_id, question_id, selected_answer, is_correct)
                VALUES (?, ?, ?, ?, ?)
            `).run(answerId, student_id, question_id, selected_answer, isCorrect ? 1 : 0); 
        });

        transaction();

        // 6. Send the results back to the frontend
        res.status(200).json({
            message: "Answer submitted successfully!",
            is_correct: isCorrect,
            previous_difficulty: student.current_difficulty,
            new_difficulty: newDifficulty,
            correct_answer: question.correct_answer // Optional: sending this back so the UI can show the right answer
        });

    } catch (error) {
        console.error("Submission Error:", error);
        res.status(500).json({ error: "Failed to submit answer." });
    }
});

app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});