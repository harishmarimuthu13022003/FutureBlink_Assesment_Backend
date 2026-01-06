# Backend Server

Express.js server for the FutureBlink AI Flow App.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Create `.env` file:
```env
PORT=5000
MONGODB_URI=mongodb://localhost:27017/futureblink
OPENROUTER_API_KEY=your_api_key_here
APP_URL=http://localhost:3000
```

3. Start the server:
```bash
npm start
# or for development:
npm run dev
```

## API Endpoints

- `POST /api/ask-ai` - Get AI response for a prompt
- `POST /api/save-conversation` - Save conversation to database
- `GET /api/conversations` - Get all saved conversations
- `GET /api/health` - Health check endpoint

