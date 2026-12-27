# The only reflective surface is the JavaScript bridge exposed to the bundled page.
# Keep its public methods; obfuscate everything else in the release build.
-keepattributes Signature
-keepclassmembers class com.nepsesathi.debug.MainActivity {
    public *;
}
