package dev.mpgd.capacitor.playintegrity;

import com.google.android.play.core.integrity.model.StandardIntegrityErrorCode;
import java.nio.charset.StandardCharsets;

/**
 * What the plugin accepts and how a Play Integrity failure becomes one of the
 * plugin's stable {@code PLAY_INTEGRITY_*} codes. Nothing here talks to Play;
 * the plugin and the JVM unit tests drive it directly.
 *
 * <p>{@code retryable} follows the Play Integrity error-code guide: a failure
 * the app can try again later with a backoff (network, throttling, a Google
 * server error, a transient device error) is retryable; one that needs the
 * player or the developer to change something (no Play Store, an outdated
 * Play Store or Play services, a wrong cloud project number) is not.
 */
final class PlayIntegrityPolicy {
    /** Play refuses a longer request hash ({@code REQUEST_HASH_TOO_LONG}). */
    static final int REQUEST_HASH_MAX_BYTES = 500;

    /** The guide recommends a one-minute bound on a standard request. */
    static final long CALL_TIMEOUT_MILLIS = 60_000L;

    static final String INVALID_ARGUMENT = "PLAY_INTEGRITY_INVALID_ARGUMENT";
    static final String NOT_PREPARED = "PLAY_INTEGRITY_NOT_PREPARED";
    static final String UNAVAILABLE = "PLAY_INTEGRITY_UNAVAILABLE";
    static final String TIMEOUT = "PLAY_INTEGRITY_TIMEOUT";
    static final String INTERRUPTED = "PLAY_INTEGRITY_INTERRUPTED";
    static final String UNKNOWN_ERROR = "PLAY_INTEGRITY_UNKNOWN_ERROR";

    /** A rejection: the stable code, a fixed message, and whether trying again later can help. */
    static final class Failure {
        final String code;
        final String message;
        final boolean retryable;

        Failure(String code, String message, boolean retryable) {
            this.code = code;
            this.message = message;
            this.retryable = retryable;
        }
    }

    private PlayIntegrityPolicy() {}

    /**
     * The Google Cloud project number as Play takes it, or null when the text
     * is not one: 1 to 19 decimal digits without a leading zero, within a
     * signed 64-bit integer.
     */
    static Long parseCloudProjectNumber(String value) {
        if (value == null || value.isEmpty() || value.length() > 19 || value.charAt(0) == '0') {
            return null;
        }
        for (int index = 0; index < value.length(); index += 1) {
            char digit = value.charAt(index);
            if (digit < '0' || digit > '9') {
                return null;
            }
        }
        try {
            return Long.parseLong(value);
        } catch (NumberFormatException overflow) {
            return null;
        }
    }

    /** A request hash Play accepts: not empty and at most 500 bytes of UTF-8. */
    static boolean isValidRequestHash(String value) {
        return value != null
            && !value.isEmpty()
            && value.getBytes(StandardCharsets.UTF_8).length <= REQUEST_HASH_MAX_BYTES;
    }

    /**
     * Whether the token provider is gone and a new one must be prepared before
     * the request can be sent again.
     */
    static boolean needsNewProvider(int errorCode) {
        return errorCode == StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID;
    }

    static Failure invalidArgument(String message) {
        return new Failure(INVALID_ARGUMENT, message, false);
    }

    static Failure notPrepared() {
        return new Failure(NOT_PREPARED, "Call prepare with the Google Cloud project number first.", false);
    }

    static Failure unavailable() {
        return new Failure(UNAVAILABLE, "Play Integrity could not start on this device.", false);
    }

    static Failure timeout() {
        return new Failure(TIMEOUT, "Play Integrity did not answer in time.", true);
    }

    static Failure interrupted() {
        return new Failure(INTERRUPTED, "The app closed before Play Integrity answered.", true);
    }

    /** A call that waited while another {@code prepare} changed the project. */
    static Failure superseded() {
        return new Failure(
            INTERRUPTED, "Another prepare call changed the Google Cloud project before Play Integrity answered.", true);
    }

    static Failure unknown() {
        return new Failure(UNKNOWN_ERROR, "Play Integrity failed without a known error code.", false);
    }

    /** The plugin failure of a {@code StandardIntegrityErrorCode}. */
    static Failure failureOf(int errorCode) {
        switch (errorCode) {
            case StandardIntegrityErrorCode.API_NOT_AVAILABLE:
                return new Failure(
                    "PLAY_INTEGRITY_API_NOT_AVAILABLE",
                    "The Play Integrity Standard API is not available; the Play Store may need an update.",
                    false);
            case StandardIntegrityErrorCode.PLAY_STORE_NOT_FOUND:
                return new Failure(
                    "PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND",
                    "No official Play Store app was found on the device.",
                    false);
            case StandardIntegrityErrorCode.NETWORK_ERROR:
                return new Failure("PLAY_INTEGRITY_NETWORK_ERROR", "No network was available.", true);
            case StandardIntegrityErrorCode.APP_NOT_INSTALLED:
                return new Failure(
                    "PLAY_INTEGRITY_APP_NOT_INSTALLED", "The calling app is not installed.", false);
            case StandardIntegrityErrorCode.PLAY_SERVICES_NOT_FOUND:
                return new Failure(
                    "PLAY_INTEGRITY_PLAY_SERVICES_NOT_FOUND",
                    "Google Play services is missing or too old.",
                    false);
            case StandardIntegrityErrorCode.APP_UID_MISMATCH:
                return new Failure(
                    "PLAY_INTEGRITY_APP_UID_MISMATCH",
                    "The calling app does not match the installed package.",
                    false);
            case StandardIntegrityErrorCode.TOO_MANY_REQUESTS:
                return new Failure(
                    "PLAY_INTEGRITY_TOO_MANY_REQUESTS",
                    "Play Integrity throttled the request or the daily quota is used up.",
                    true);
            case StandardIntegrityErrorCode.CANNOT_BIND_TO_SERVICE:
                return new Failure(
                    "PLAY_INTEGRITY_CANNOT_BIND_TO_SERVICE",
                    "The Play Store service could not be reached; the Play Store may need an update.",
                    false);
            case StandardIntegrityErrorCode.GOOGLE_SERVER_UNAVAILABLE:
                return new Failure(
                    "PLAY_INTEGRITY_GOOGLE_SERVER_UNAVAILABLE", "A Google server error occurred.", true);
            case StandardIntegrityErrorCode.PLAY_STORE_VERSION_OUTDATED:
                return new Failure(
                    "PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED", "The Play Store needs an update.", false);
            case StandardIntegrityErrorCode.PLAY_SERVICES_VERSION_OUTDATED:
                return new Failure(
                    "PLAY_INTEGRITY_PLAY_SERVICES_VERSION_OUTDATED",
                    "Google Play services needs an update.",
                    false);
            case StandardIntegrityErrorCode.CLOUD_PROJECT_NUMBER_IS_INVALID:
                return new Failure(
                    "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID",
                    "The Google Cloud project number is invalid or has no Play Integrity API.",
                    false);
            case StandardIntegrityErrorCode.REQUEST_HASH_TOO_LONG:
                return new Failure(
                    "PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG", "The request hash is too long.", false);
            case StandardIntegrityErrorCode.CLIENT_TRANSIENT_ERROR:
                return new Failure(
                    "PLAY_INTEGRITY_CLIENT_TRANSIENT_ERROR", "A transient error occurred on the device.", true);
            case StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID:
                return new Failure(
                    "PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID",
                    "The token provider expired and a new one could not serve the request.",
                    true);
            case StandardIntegrityErrorCode.INTERNAL_ERROR:
                return new Failure("PLAY_INTEGRITY_INTERNAL_ERROR", "Play Integrity failed internally.", true);
            default:
                return unknown();
        }
    }
}
