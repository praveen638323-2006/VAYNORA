# VAYNORA
Real-Time Communication Platform
# VAYNORA 🚀
### Beyond Every Connection.

**A Modern Real-Time Communication & Collaboration Platform**

VAYNORA is a full-stack real-time communication platform designed to bring personal messaging, group collaboration, file sharing and intelligent workspace features together in one unified application.

Built with React and Flask, VAYNORA focuses on seamless communication, secure authentication, real-time interactions and a modern user experience.

---

## ✨ Key Features

### 💬 Real-Time Communication
- One-to-one personal messaging.
- Group conversations.
- Real-time message delivery using WebSockets.
- Message interactions and reactions.
- Reply, forward, edit and delete functionality.
- Message pinning and saving.

### 📁 Media & File Sharing
- Share images, videos and documents.
- Drag-and-drop file sharing.
- Direct camera capture support.
- Shared media and document access.

### 🔐 Authentication & Security
- Email and password authentication.
- Firebase Phone OTP authentication.
- JWT-based authentication.
- CSRF protection.
- Secure password handling.
- Configurable transport security.

### 🧠 Knowledge Space
- Organize useful knowledge.
- Search and manage knowledge content.
- Convert relevant conversations into knowledge items.

### 🎨 Personalization
- Customizable themes.
- Responsive interface.
- User profile management.
- Modern visual design.

### 🛠️ Additional Workspace Features
- Document Studio.
- Moments.
- Game Zone.
- Lock Vault.
- Music Library.
- Business Workspace.

*Feature availability and verification status may vary by module.*

---

## 🧰 Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, JavaScript, Vite |
| Backend | Python, Flask |
| Real-Time | Flask-SocketIO, WebSockets |
| Database | PostgreSQL, SQLAlchemy |
| Migrations | Alembic, Flask-Migrate |
| Authentication | JWT, Firebase Authentication |
| Real-Time Infrastructure | Redis |
| Storage | Local Storage / S3-Compatible Storage |
| Testing | Python unittest, Node.js tests |
| Deployment Preparation | Gunicorn, Heroku configuration |

---

## 🏗️ Architecture

```text
                 VAYNORA
                    |
          React + Vite Frontend
                    |
             API / WebSocket
                    |
             Flask Backend
                    |
       +------------+------------+
       |            |            |
   PostgreSQL     Redis       Storage
       |            |            |
   User Data    Real-Time    Attachments
                Messaging    & Media
```

---

## 📂 Project Structure

```text
VAYNORA/
│
├── backend/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── tests/
│   ├── migrations/
│   ├── app.py
│   ├── config.py
│   └── requirements.txt
│
├── frontend/
│   ├── src/
│   ├── tests/
│   ├── package.json
│   └── vite.config.js
│
├── Procfile
├── runtime.txt
├── .gitignore
│
├── BACKUP_RECOVERY_RUNBOOK.md
├── SECURITY_ARCHITECTURE.md
├── ENCRYPTION_KEY_MANAGEMENT.md
├── TLS_TRANSPORT_SECURITY.md
└── VAYNORA_ROADMAP.md
```

---

## ⚙️ Local Installation

### Prerequisites

- Python 3.12
- Node.js and npm
- PostgreSQL
- Redis
- Git

### 1. Clone Repository

```bash
git clone https://github.com/praveen638323-2006/VAYNORA.git

cd VAYNORA
```

### 2. Backend Setup

```bash
cd backend

python -m venv .venv
```

Activate virtual environment:

Windows:

```powershell
.venv\Scripts\Activate.ps1
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Configure local environment using the provided `.env.example` as a reference.

Never commit your actual `.env` file.

### 3. Frontend Setup

Open another terminal:

```bash
cd frontend

npm install
```

Configure frontend environment variables using `frontend/.env.example`.

### 4. Run Backend

From the backend directory:

```bash
python app.py
```

### 5. Run Frontend

From the frontend directory:

```bash
npm run dev
```

Open the local URL displayed by Vite in your browser.

*PostgreSQL, Redis, Firebase and other required services must be configured before their dependent features can operate.*

---

## 🧪 Testing

Backend tests:

```bash
cd backend

python -m unittest discover -s tests
```

Frontend tests:

```bash
cd frontend

node --test tests/*.test.mjs
```

Lint:

```bash
npx eslint src
```

Production build:

```bash
npm run build
```

---

## 🔒 Security

VAYNORA includes security-focused implementation such as:

- JWT authentication.
- CSRF protection.
- Firebase ID token verification.
- Environment-based secret management.
- Configurable database and Redis TLS.
- Secure storage configuration.

Never publish `.env` files, service account credentials, private keys, database backups or user-uploaded content.

---

## 📱 Project Vision

Our goal is to create a unified digital workspace where people can communicate, collaborate and manage useful information through one modern platform.

**VAYNORA – Beyond Every Connection.**

---

## 🚧 Project Status

VAYNORA is under active development.

Features are being implemented, tested and prepared for deployment. Some integrations and production verification steps may still be pending.

---

## 👨‍💻 Author

**Praveen Kumar**

Full Stack Developer

GitHub: [praveen638323-2006](https://github.com/praveen638323-2006)

Building modern web applications and real-time communication solutions.
---

## 📄 License

License to be determined.

---

*Built with dedication to make digital communication more connected, secure and collaborative.*
