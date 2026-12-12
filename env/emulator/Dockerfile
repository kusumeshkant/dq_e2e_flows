# Firebase Auth Emulator for the local stack (project "demo-dq-e2e": a demo-
# project never reaches Google). Version pinned in env/versions.json.
FROM node:24-alpine
ARG FIREBASE_TOOLS_VERSION=15.39.0
RUN npm install -g firebase-tools@${FIREBASE_TOOLS_VERSION} && npm cache clean --force
WORKDIR /emulator
COPY firebase.json .
EXPOSE 9099
CMD ["firebase", "emulators:start", "--only", "auth", "--project", "demo-dq-e2e"]
