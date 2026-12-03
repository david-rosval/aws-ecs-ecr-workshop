# Imagen base desde Amazon ECR Public (espejo oficial de Docker Hub): sin límites de pull de Docker Hub.
FROM public.ecr.aws/docker/library/node:24-alpine

# La versión se "hornea" en la imagen: docker build --build-arg APP_VERSION=v2 ...
ARG APP_VERSION=v1
ENV APP_VERSION=${APP_VERSION} \
    NODE_ENV=production \
    PORT=8080

WORKDIR /app
COPY package.json ./
COPY src ./src

# No correr como root dentro del contenedor.
USER node
EXPOSE 8080

# exec form: node es el PID 1 y recibe el SIGTERM que envía ECS al parar la tarea.
CMD ["node", "src/server.mjs"]
