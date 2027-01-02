BINARY := bin/opsctl
CMD := ./cmd/opsctl

.PHONY: all build web go test lint clean

all: build

web:
	cd web && npm run build && touch ../internal/ui/dist/.gitkeep

go:
	mkdir -p bin
	go build -o $(BINARY) $(CMD)

build: web go

test:
	go test ./...
	cd web && npm run typecheck

lint:
	golangci-lint run ./...
	cd web && npm run lint

clean:
	rm -rf bin internal/ui/dist/*
	touch internal/ui/dist/.gitkeep
