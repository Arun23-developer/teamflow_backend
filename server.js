const express = require('express');
const app = express();
const port = 3000;

app.use(express.json());


let notes = [
    { id: 1, title: 'Learn REST', done: 'false' },
    { id: 2, title: 'Build an API', done: 'false' },
];
let nextId = 3;
app.get('/', (req, res) => {
    res.send('{"message": "Notes API is running"}');
});
app.get('/notes', (req, res) => {
    res.json(notes);
});

app.get('/notes/:id', (req, res) => {
    const note = notes.find((n) => n.id === Number(req.params.id));
    if (!note) {
        return res.status(404).json({ error: 'Note not found' });
    }
    res.json(note);
});

app.post('/notes', (req, res) => {
    const { title } = req.body;
    if (!title || typeof title !== 'string') {
        return res.status(400).json({ error: 'Title is required' });
    }
        const Note = { id: nextId++, title: title.trim(), done: 'false' };
        notes.push(Note);
        res.status(201).json(Note);
});
app.put('/notes/:id', (req, res) => {
    const note = notes.find((n) => n.id === Number(req.params.id));
    if (!note) {
        return res.status(404).json({ error: 'Note not found' });
    }   
    if (typeof req.body.title === 'string') note.title = req.body.title.trim();
    if (typeof req.body.done === 'boolean') note.done = req.body.done;
    res.json(note);
});

app.delete('/notes/:id', (req, res) => {
    const Index = notes.findIndex((n) => n.id === Number(req.params.id));
if (Index === -1) {
    return res.status(404).json({ error: 'Note not found' });
    }
notes.splice(Index, 1);
res.status(204).send();
});

app.use((req, res) => {
    res.status(404).json({ error: 'RRoute not found' });
});

app.listen(port, () => {
    console.log(`Notes API is Listening on http://localhost:${port}`);
});
