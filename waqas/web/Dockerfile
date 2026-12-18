FROM python:3.12-slim-bookworm
WORKDIR /app
RUN pip install --no-cache-dir fastapi uvicorn google-cloud-storage google-cloud-firestore "modal>=1.6,<2"
COPY . .
USER 65534:65534
ENV HOME=/tmp
CMD ["uvicorn","server:app","--host","0.0.0.0","--port","8080"]
