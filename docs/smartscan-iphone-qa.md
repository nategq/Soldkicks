# SmartScan device release gate

Use a protected Preview of the exact candidate commit and the isolated SoldKicks
Sandbox. Apply the additive exact-code function to Sandbox before collecting
results. Do not activate paid providers, change Production, or use personal
photos or identifiable labels in reports.

On an actual iPhone (not an emulated viewport), open the Preview's **SmartScan**
in Safari, record iPhone model, iOS version, commit, lighting and Wi-Fi/cellular.
Give camera permission and use the rear camera. Repeat with Safari cold, then
warm. Run the same fixtures in seller listing and Studio's optional borrowed
camera mode, checking that exit leaves the broadcast running.

1. Present 5 distinct known UPC/EAN labels and 5 known SKU/size labels, using
   separately verified exact catalog fixtures. Include one unknown barcode next
   to a known printed style. Start timing when the label is steady and record
   when a correct result first renders; record lookup request duration separately
   using Safari Web Inspector. Do not count time to center the shoe as API time.
2. Present 10 loose shoes, including similar colorways and at least 2 out-of-
   catalog shoes. Capture first result, top-three coverage, time to result,
   false locks, and whether the reference image accurately represents the SKU.
   Unknown and ambiguous shoes must never silently become exact.
3. Check no auto-upload in low light, under blur or fast motion; then confirm the
   same shoe locks once steady. Test deny/regrant, rotate, background/resume,
   dismiss/reopen, and physically blocked camera without trapping navigation.
   Confirm correction only proposes moderated evidence and does not overwrite
   a catalog identity.
4. Report first-choice accuracy, top-three accuracy, false-lock count, miss
   count, and p50/p95 time per mode, all with sample counts. Keep cold and warm
   samples distinct, and report separately the warm exact API p95 (target
   <300 ms). Browser network time and time from steady frame to visible result
   are different metrics. Do not claim the latency target is verified from a
   local SQL fixture.

Do not merge until approved reference coverage and the real device results are
reviewed. There is no Production configuration change in this procedure.
