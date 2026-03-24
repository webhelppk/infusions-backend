import app, { port } from "./app.js";

app.listen(port, () => {
  console.log(`infusions-backend running on http://localhost:${port}`);
});
