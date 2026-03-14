require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js'); // <-- Mozilla's official engine
const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Connect to the SQLite database
const dbPath = path.join(__dirname, 'peblo.db');
const db = new Database(dbPath);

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

app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});