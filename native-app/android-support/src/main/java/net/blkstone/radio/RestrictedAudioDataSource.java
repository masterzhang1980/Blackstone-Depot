package net.blkstone.radio;

import android.annotation.SuppressLint;
import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSpec;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Collections;

/** One immutable credential/episode pair per media source. No redirects or fallback schemes. */
@SuppressLint("UnsafeOptInUsageError")
final class RestrictedAudioDataSource extends BaseDataSource {
    private final String allowedUrl;
    private final String authorization;
    private HttpURLConnection connection;
    private InputStream input;
    private boolean opened;
    private long remaining;

    RestrictedAudioDataSource(PlaybackRequest request) {
        super(true);
        allowedUrl = request.url;
        authorization = request.authorization;
    }

    @Override public long open(DataSpec spec) throws IOException {
        if (!allowedUrl.equals(spec.uri.toString()) || spec.httpMethod != DataSpec.HTTP_METHOD_GET
                || spec.httpBody != null) {
            throw new IOException("audio_request_rejected");
        }
        transferInitializing(spec);
        try {
            connection = (HttpURLConnection) URI.create(allowedUrl).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(20000);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Accept", "audio/*,application/octet-stream");
            if (authorization != null) connection.setRequestProperty("Authorization", authorization);
            if (spec.position > 0 || spec.length != C.LENGTH_UNSET) {
                String end = "";
                if (spec.length != C.LENGTH_UNSET) {
                    if (spec.length <= 0 || spec.position > Long.MAX_VALUE - (spec.length - 1)) {
                        throw new IOException("audio_range_invalid");
                    }
                    end = Long.toString(spec.position + spec.length - 1);
                }
                connection.setRequestProperty("Range", "bytes=" + spec.position + "-" + end);
            }
            int status = connection.getResponseCode();
            if (status != 200 && status != 206) {
                // Never follow Location, including same-host redirects. Never echo server bodies.
                throw new IOException("audio_http_" + status);
            }
            if (status == 206) {
                String range = connection.getHeaderField("Content-Range");
                if (range == null || !range.startsWith("bytes " + spec.position + "-")) {
                    throw new IOException("audio_range_invalid");
                }
            }
            String encoding = connection.getHeaderField("Content-Encoding");
            if (encoding != null && !encoding.equalsIgnoreCase("identity")) {
                throw new IOException("audio_encoding_unsupported");
            }
            long contentLength = parseLength(connection.getHeaderField("Content-Length"));
            long skip = status == 200 ? spec.position : 0;
            if (contentLength != C.LENGTH_UNSET && skip > contentLength) {
                throw new IOException("audio_range_invalid");
            }
            input = connection.getInputStream();
            remaining = spec.length != C.LENGTH_UNSET ? spec.length
                    : contentLength == C.LENGTH_UNSET ? C.LENGTH_UNSET : contentLength - skip;
            opened = true;
            transferStarted(spec);
            byte[] buffer = new byte[8192];
            while (skip > 0) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("audio_cancelled");
                int count = input.read(buffer, 0, (int) Math.min(skip, buffer.length));
                if (count == -1) throw new IOException("audio_range_invalid");
                skip -= count;
                bytesTransferred(count);
            }
            return remaining;
        } catch (IOException | RuntimeException exception) {
            try { close(); } catch (IOException ignored) { }
            // Suppress low-level causes which may contain request headers or server responses.
            String message = exception.getMessage();
            throw new IOException(message != null && message.matches("audio_[a-z0-9_]+")
                    ? message : "audio_network_error");
        }
    }

    @Override public int read(byte[] buffer, int offset, int length) throws IOException {
        if (length == 0) return 0;
        if (remaining == 0) return C.RESULT_END_OF_INPUT;
        if (input == null) throw new IOException("audio_not_open");
        int count;
        try {
            count = input.read(buffer, offset,
                    remaining == C.LENGTH_UNSET ? length : (int) Math.min(length, remaining));
        } catch (IOException exception) {
            throw new IOException("audio_network_error");
        }
        if (count == -1) {
            if (remaining != C.LENGTH_UNSET && remaining > 0) throw new IOException("audio_truncated");
            return C.RESULT_END_OF_INPUT;
        }
        if (remaining != C.LENGTH_UNSET) remaining -= count;
        bytesTransferred(count);
        return count;
    }

    @Override public Uri getUri() { return opened ? Uri.parse(allowedUrl) : null; }

    @Override public Map<String, List<String>> getResponseHeaders() {
        // Do not propagate response cookies or arbitrary upstream headers into player diagnostics.
        return Collections.emptyMap();
    }

    @Override public void close() throws IOException {
        try {
            if (input != null) input.close();
        } catch (IOException exception) {
            throw new IOException("audio_close_error");
        } finally {
            input = null;
            if (connection != null) connection.disconnect();
            connection = null;
            if (opened) { opened = false; transferEnded(); }
        }
    }

    private static long parseLength(String value) {
        try { long length = Long.parseLong(value); return length >= 0 ? length : C.LENGTH_UNSET; }
        catch (NumberFormatException exception) { return C.LENGTH_UNSET; }
    }
}
