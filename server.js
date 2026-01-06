const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const axios = require('axios');

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/futureblink', {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => console.log('MongoDB connected successfully'))
.catch((err) => console.error('MongoDB connection error:', err));

// Conversation Schema
const conversationSchema = new mongoose.Schema({
  prompt: {
    type: String,
    required: true,
  },
  response: {
    type: String,
    required: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

const Conversation = mongoose.model('Conversation', conversationSchema);

// Helper function to clean AI response from unwanted tokens and extract only the answer
function cleanAIResponse(text) {
  if (!text || typeof text !== 'string') return text;
  
  let cleaned = text;
  
  // First, try to extract just the direct answer if evaluation content is present
  // Look for the first sentence/paragraph before any evaluation markers
  const lines = cleaned.split('\n');
  const evaluationKeywords = ['human evaluation', 'evaluation', 'question:', 'expected answer:', 'model\'s answer:', 'score:', 'example'];
  
  let answerLines = [];
  let foundEvaluation = false;
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].toLowerCase();
    const hasEvaluationKeyword = evaluationKeywords.some(keyword => line.includes(keyword));
    
    if (hasEvaluationKeyword) {
      foundEvaluation = true;
      break;
    }
    
    // If line starts with ### or contains markdown headers, it's likely a section header
    if (lines[i].trim().startsWith('###')) {
      foundEvaluation = true;
      break;
    }
    
    // Collect lines that are part of the answer
    if (lines[i].trim() && !line.includes('input:') && !line.includes('output:')) {
      answerLines.push(lines[i]);
    }
  }
  
  // If we found evaluation content, use only the answer lines
  if (foundEvaluation && answerLines.length > 0) {
    cleaned = answerLines.join('\n');
  }
  
  // Remove evaluation sections, scores, examples, and unwanted tokens
  cleaned = cleaned
    // Remove "Human Evaluation" sections
    .replace(/###?\s*Human\s+Evaluation.*/gi, '')
    // Remove "Example" sections
    .replace(/###?\s*Example\s+\d+.*/gi, '')
    // Remove score lines (e.g., "Score: 5/5")
    .replace(/score:?\s*\d+\/?\d*[^\n]*/gi, '')
    // Remove "Question:" lines
    .replace(/question:?\s*[^\n]+/gi, '')
    // Remove "Expected Answer:" lines
    .replace(/expected\s+answer:?\s*[^\n]+/gi, '')
    // Remove "Model's Answer:" labels but keep the answer
    .replace(/model'?s\s+answer:?\s*/gi, '')
    // Remove evaluation text blocks
    .replace(/the\s+model'?s\s+answer\s+is.*/gi, '')
    // Remove [s] and [/s] tokens
    .replace(/\[\/s\]/gi, '')
    .replace(/\[s\]/gi, '')
    // Remove <s> and </s> tokens
    .replace(/<\/?s>/gi, '')
    // Remove other common control tokens
    .replace(/\[INST\]/gi, '')
    .replace(/\[\/INST\]/gi, '')
    .replace(/\[\/ASSISTANT\]/gi, '')
    .replace(/\[ASSISTANT\]/gi, '')
    // Remove markdown headers
    .replace(/^#{1,6}\s+.*$/gm, '')
    // Remove input/output labels
    .replace(/input:?\s*/gi, '')
    .replace(/output:?\s*/gi, '')
    // Remove multiple consecutive newlines
    .replace(/\n{3,}/g, '\n\n')
    // Remove multiple consecutive spaces
    .replace(/  +/g, ' ')
    // Remove spaces before punctuation
    .replace(/\s+([.,!?;:])/g, '$1')
    // Remove leading/trailing whitespace
    .trim();
  
  return cleaned;
}

// API Routes

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

// Ask AI endpoint
app.post('/api/ask-ai', async (req, res) => {
  try {
    const { prompt } = req.body;

    if (!prompt || prompt.trim() === '') {
      return res.status(400).json({ error: 'Prompt is required' });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return res.status(500).json({ error: 'OpenRouter API key is not configured' });
    }

    // Use model from environment variable or fallback to free models
    const model = process.env.OPENROUTER_MODEL || 'mistralai/mistral-7b-instruct:free';
    
    console.log(`Using model: ${model}`);
    
    // Call OpenRouter API
    const response = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: model,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      },
      {
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
          'X-Title': 'FutureBlink AI Flow App',
        },
      }
    );

    let aiResponse = response.data.choices[0]?.message?.content || 'No response from AI';

    // Clean unwanted tokens and formatting from the response
    aiResponse = cleanAIResponse(aiResponse);

    res.json({
      success: true,
      response: aiResponse,
    });
  } catch (error) {
    console.error('Error calling OpenRouter API:', error.response?.data || error.message);
    
    const errorMessage = error.response?.data?.error?.message || error.message;
    const errorCode = error.response?.data?.error?.code;
    
    // Provide helpful error message for invalid model
    if (errorMessage && errorMessage.includes('not a valid model')) {
      return res.status(500).json({
        error: 'Invalid model ID',
        details: errorMessage,
        suggestion: 'Try using one of these free models: mistralai/mistral-7b-instruct:free, meta-llama/llama-3.2-3b-instruct:free, or google/gemini-flash-1.5-8b:free. Set OPENROUTER_MODEL in your .env file.',
      });
    }
    
    res.status(500).json({
      error: 'Failed to get AI response',
      details: errorMessage,
      code: errorCode,
    });
  }
});

// Save conversation endpoint
app.post('/api/save-conversation', async (req, res) => {
  try {
    const { prompt, response } = req.body;

    if (!prompt || !response) {
      return res.status(400).json({ error: 'Both prompt and response are required' });
    }

    const conversation = new Conversation({
      prompt,
      response,
    });

    const savedConversation = await conversation.save();

    res.json({
      success: true,
      message: 'Conversation saved successfully',
      data: savedConversation,
    });
  } catch (error) {
    console.error('Error saving conversation:', error);
    res.status(500).json({
      error: 'Failed to save conversation',
      details: error.message,
    });
  }
});

// Get all conversations endpoint
app.get('/api/conversations', async (req, res) => {
  try {
    const conversations = await Conversation.find()
      .sort({ createdAt: -1 })
      .limit(50);

    res.json({
      success: true,
      data: conversations,
    });
  } catch (error) {
    console.error('Error fetching conversations:', error);
    res.status(500).json({
      error: 'Failed to fetch conversations',
      details: error.message,
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});

