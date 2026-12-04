#!/bin/sh
# Generate nginx config for APP_BASE ("" = domain root, or "/mykynd") then start nginx.
set -eu
BASE="${APP_BASE:-}"
BASE="${BASE%/}"
ROOT="/usr/share/nginx/html"

cat > /etc/nginx/conf.d/default.conf <<EOF
map \$http_x_forwarded_proto \$forwarded_proto {
    default \$http_x_forwarded_proto;
    ''      \$scheme;
}

server {
    listen 80;
    server_name _;
    root ${ROOT};
    index index.html;
    include /etc/nginx/snippets/security-headers.conf;

    resolver 127.0.0.11 valid=10s ipv6=off;
    set \$backend backend:3001;

    client_max_body_size 6m;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1024;

    location ${BASE}/api/ {
        rewrite ^${BASE}(/api/.*)\$ \$1 break;
        proxy_pass http://\$backend;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$forwarded_proto;
        proxy_read_timeout 60s;
    }

    location ^~ ${BASE}/images/ {
        alias /usr/share/nginx/html${BASE}/images/;
        error_page 404 = @backend_images;
    }

    location @backend_images {
        rewrite ^${BASE}(/images/.*)\$ \$1 break;
        proxy_pass http://\$backend;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$forwarded_proto;
    }

    location = ${BASE}/admin { return 301 ${BASE}/admin/; }
    location = ${BASE}/provider { return 301 ${BASE}/provider/; }
    location = ${BASE}/vendor { return 301 ${BASE}/vendor/; }
    location = ${BASE}/superadmin { return 301 ${BASE}/superadmin/; }
EOF

if [ -n "$BASE" ]; then
  cat >> /etc/nginx/conf.d/default.conf <<EOF
    location = ${BASE} { return 301 ${BASE}/; }
EOF
fi

cat >> /etc/nginx/conf.d/default.conf <<EOF
    location ${BASE}/admin/ {
        try_files \$uri \$uri/ ${BASE}/admin/index.html;
    }

    location ${BASE}/provider/ {
        try_files \$uri \$uri/ ${BASE}/provider/index.html;
    }

    location ${BASE}/vendor/ {
        try_files \$uri \$uri/ ${BASE}/vendor/index.html;
    }

    location ${BASE}/superadmin/ {
        try_files \$uri \$uri/ ${BASE}/superadmin/index.html;
    }

    location ${BASE}/assets/ {
        expires 1y;
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "public, immutable";
        try_files \$uri =404;
    }

    location = ${BASE}/sitemap.xml {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Forwarded-Proto \$forwarded_proto;
    }

    location ${BASE}/ {
        try_files \$uri @ssr;
    }

    location @ssr {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$forwarded_proto;
        proxy_connect_timeout 2s;
        proxy_read_timeout 10s;
        proxy_intercept_errors on;
        error_page 502 503 504 = ${BASE}/index.html;
    }

    location = ${BASE}/index.html {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }

    location = ${BASE}/admin/index.html {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }

    location = ${BASE}/provider/index.html {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }

    location = ${BASE}/vendor/index.html {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }

    location = ${BASE}/superadmin/index.html {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }
}
EOF

if [ -f /app/ssr/server-ssr.mjs ]; then
  SSR_PORT=4173 \
  SSR_HOST=127.0.0.1 \
  APP_BASE="${BASE}" \
  SSR_API_BASE="http://backend:3001/api" \
  SSR_HTML_PATH="${ROOT}${BASE}/index.html" \
  SSR_ENTRY_PATH="/app/ssr/dist/server/entry-server.js" \
  NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=96}" \
  node /app/ssr/server-ssr.mjs &
fi

exec nginx -g 'daemon off;'
