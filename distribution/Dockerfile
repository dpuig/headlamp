FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN addgroup -S keelglass && adduser -S keelglass -G keelglass
WORKDIR /headlamp
COPY headlamp-server LICENSE NOTICE ./
COPY frontend ./frontend
COPY prometheus ./static-plugins/prometheus
COPY magnesium ./static-plugins/magnesium
ENV HEADLAMP_STATIC_PLUGINS_DIR=/headlamp/static-plugins \
    HEADLAMP_CONFIG_DEFAULT_LIGHT_THEME="Magnesium Light" \
    HEADLAMP_CONFIG_DEFAULT_DARK_THEME="Magnesium Dark"
USER keelglass
EXPOSE 4466
ENTRYPOINT ["/headlamp/headlamp-server", "-html-static-dir", "/headlamp/frontend"]
