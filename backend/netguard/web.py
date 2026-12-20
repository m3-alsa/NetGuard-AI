from uuid import UUID

from flask import Flask, request

from . import (
    access,
    assets,
    backups,
    catalog,
    console,
    delivery,
    dictionary,
    drafts,
    engagements,
    evidence,
    explorer,
    knowledge,
    notices,
    reports,
    storage,
    tasks,
)


def create_app():
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 4096
    notices.init(app)
    app.register_blueprint(catalog.routes)
    app.register_blueprint(dictionary.routes)
    app.register_blueprint(backups.routes)
    app.register_blueprint(console.routes)
    app.register_blueprint(explorer.routes)
    app.register_blueprint(notices.routes)
    app.register_blueprint(assets.routes)
    app.register_blueprint(delivery.routes)
    app.register_blueprint(drafts.routes)
    app.register_blueprint(reports.routes)
    app.register_blueprint(knowledge.routes)
    app.register_blueprint(access.routes)
    app.register_blueprint(tasks.routes)
    app.register_blueprint(evidence.routes)
    app.register_blueprint(engagements.routes)
    app.before_request(access.authorize)

    @app.get("/ready")
    def ready():
        return "", 204

    @app.after_request
    def no_cache(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    @app.errorhandler(storage.dbapi.Error)
    @app.errorhandler(OSError)
    def unavailable(error):
        app.logger.warning("Database unavailable (%s)", type(error).__name__)
        return {
            "database": "offline",
            "worker": "unknown",
            "code": "DB_UNAVAILABLE",
            "message": "Cannot reach the development database.",
        }, 503

    @app.get("/api/v1/health")
    def health():
        return console.health()

    @app.post("/api/v1/checks")
    def submit():
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            return {"code": "CROSS_SITE", "message": "Use the local console."}, 403
        body = request.get_json(silent=True)
        try:
            if not isinstance(body, dict) or set(body) != {"id"}:
                raise ValueError
            key = UUID(str(body["id"]))
        except ValueError:
            return {"code": "INVALID_CHECK", "message": "Expected a check UUID."}, 400
        pending = storage.submit(key)
        return {"id": str(key)}, 202 if pending else 200

    return app


if __name__ == "__main__":
    storage.initialize()
    access.initialize()
    create_app().run(host="0.0.0.0", port=5050, debug=False)
