.PHONY: health demo extension-install server test-server extension-build

server:
	python -m uvicorn server.api.main:app --reload --host 127.0.0.1 --port 8000

health:
	curl -sS http://127.0.0.1:8000/health

demo:
	python -m http.server 8080 --directory demo/enterprise-portal

extension-build:
	cd extension && npm install && npm run build

test-server:
	cd server && python -m pytest
