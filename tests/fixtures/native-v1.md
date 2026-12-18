# Native backup interoperability fixture

`native-v1.json` is an actual Foundation JSONEncoder v1 Flightbook backup; all entries are invented. It includes a leap-day local date, non-ASCII/slash/quoted/multiline text, a fractional Foundation reference date, coordinates near zero, airport snapshots, stable UUIDs, a user-supplied time, and an archived route with its original observed measure and provider reference.

To reproduce it on a Mac with Swift, first export the legacy source from the same repository. The schema is pinned to the last native commit; the new app itself does not require Swift or Xcode.

```sh
tmp=$(mktemp -d)
for file in Flight Metrics Backup; do
  git show a5ba4ecb98703d617a3decfa292e67b60c5be7cd:Flightbook/Core/$file.swift > "$tmp/$file.swift"
done
swiftc "$tmp/Flight.swift" "$tmp/Metrics.swift" "$tmp/Backup.swift" tests/fixtures/native-v1.swift -o "$tmp/make-fixture"
"$tmp/make-fixture" > tests/fixtures/native-v1.json
# Feed an exported web backup of this same fixture back to the original codec:
"$tmp/make-fixture" verify /path/to/web-reexport.json
```

This checked-in fixture was generated on Linux with the original app sources, signed Swift 6.0.3 Foundation and the same SHA-256 primitive (OpenSSL in place of Apple's macOS-only CryptoKit import). The original checksum matches the web re-export; the native decoder also accepted the re-export and verified its archived evidence. A separate synthetic 500-flight sweep exercised control characters, Unicode, fractional dates and near-zero, negative-zero and subnormal doubles in a web-to-native import. Different Swift/libm versions can yield a last-bit difference in calculated great-circle distances; always compare imports to their own recorded snapshots, not freshly recomputed floating-point fields.
