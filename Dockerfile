# Tiny zero-dependency Docker setup for deploying Splitr online
FROM eclipse-temurin:21-jdk-alpine

WORKDIR /app

# Copy project files
COPY Server.java index.html login.html style.css app.js manifest.json sw.js icon.svg ./

# Compile the Java backend
RUN javac Server.java

# Default port (cloud hosts like Render / Railway override PORT automatically)
ENV PORT=8080
ENV DATA_DIR=/data

EXPOSE 8080

CMD ["java", "Server"]
