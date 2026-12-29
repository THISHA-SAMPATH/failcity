Message definitions shared by the servers and the website.

After a change, run `npm ci` in `web/` once, then in this folder:

    go run github.com/bufbuild/buf/cmd/buf@v1.76.0 lint
    go run github.com/bufbuild/buf/cmd/buf@v1.76.0 generate

Commit the generated files together with the change.
