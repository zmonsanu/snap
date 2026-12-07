import { createApp } from './app.js';
import { config } from './config.js';
import { openDatabase } from './shared/db.js';

createApp(openDatabase()).listen(config.port, () => {
  console.log(`Snap (${config.env}) escuchando en http://localhost:${config.port}`);
});
