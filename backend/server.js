// Local development entry point (npm start). On Vercel the app is served from api/index.js instead.
require('dotenv').config();
const app = require('./app');

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Financial Forms System running at http://localhost:${port}`));
