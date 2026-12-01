-- Local development only. Runs once when the Docker volume is first created.
-- goalflow_app: group role that migrations grant table access to (created here and in migration 0001).
-- goalflow_api: login used by the API. Not superuser, no BYPASSRLS, so row-level security applies.

CREATE ROLE goalflow_app NOLOGIN;
CREATE ROLE goalflow_api LOGIN PASSWORD 'goalflow_api_dev' IN ROLE goalflow_app;

CREATE DATABASE goalflow_test;
