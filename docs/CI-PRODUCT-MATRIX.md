# Ma trận CI sản phẩm (chờ bật workflow)

Push file workflow bị GitHub chặn vì token thiếu workflow scope (thử lại WS811 2026-12-24, vẫn bị chặn: refusing to allow an OAuth App to create or update workflow without workflow scope). Cách bật: Ethan chạy gh auth refresh -h github.com -s workflow trên máy mình, hoặc tạo file .github/workflows/product-matrix.yml trên GitHub web bằng nội dung dưới đây.
Khi được cấp quyền, chuyển nội dung dưới vào thư mục workflows của GitHub
với tên product-matrix.yml. Ma trận: Windows/macOS/Ubuntu × Node 22/26,
kiểm Git có sẵn trên máy CI sạch, chạy test lớp sản phẩm ws810.

```yaml
name: product-matrix
on:
  pull_request:
    branches: [master]
permissions:
  contents: read
jobs:
  product-onboarding:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
        node-version: [22, 26]
    runs-on: ${{ matrix.os }}
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node-version }}
      - name: Git co san tren may CI sach
        run: git --version
      - name: Test lop san pham nguoi moi (HY-5/HY-6/HY-7/HY-12)
        run: node --test m0.5/project-control/tests/ws810-product-onboarding.test.mjs m0.5/project-control/tests/ws811-product-trust.test.mjs m0.5/project-control/tests/ws812-machine-operator-safe.test.mjs
```
