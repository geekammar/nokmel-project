FROM node:24.22.3-bookworm-slim

ENV PNPM_HOME=/home/node/.local/share/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
RUN mkdir -p /app /home/node/.local/share/pnpm && chown -R node:node /app /home/node/.local

WORKDIR /app
USER node
RUN npm install --global --prefix /home/node/.local pnpm@11.25.0
ENV PATH=/home/node/.local/bin:${PATH}

COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY --chown=node:node . .
RUN pnpm build

ARG BUILD_SHA
ENV BUILD_SHA=${BUILD_SHA}
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
