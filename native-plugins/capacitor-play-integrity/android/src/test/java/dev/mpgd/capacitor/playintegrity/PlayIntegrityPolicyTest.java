package dev.mpgd.capacitor.playintegrity;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.google.android.play.core.integrity.model.StandardIntegrityErrorCode;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

/**
 * Locks the plugin's wire contract: what it accepts, and the stable
 * {@code PLAY_INTEGRITY_*} code and retry answer of every
 * {@code StandardIntegrityErrorCode} of Play Integrity 1.7.0. The TypeScript
 * list in {@code src/errors.ts} names the same codes.
 */
public class PlayIntegrityPolicyTest {
    @Test
    public void cloudProjectNumberIsDecimalDigitsWithinALong() {
        assertEquals(Long.valueOf(123456789012L), PlayIntegrityPolicy.parseCloudProjectNumber("123456789012"));
        assertEquals(Long.valueOf(1L), PlayIntegrityPolicy.parseCloudProjectNumber("1"));
        assertEquals(
            Long.valueOf(Long.MAX_VALUE), PlayIntegrityPolicy.parseCloudProjectNumber("9223372036854775807"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber(null));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber(""));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("0"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("0123"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("-12"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("12 "));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("1e5"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("my-project"));
        // One past Long.MAX_VALUE, and a twenty-digit number.
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("9223372036854775808"));
        assertNull(PlayIntegrityPolicy.parseCloudProjectNumber("12345678901234567890"));
    }

    @Test
    public void requestHashIsBoundedInBytes() {
        assertTrue(PlayIntegrityPolicy.isValidRequestHash("a"));
        assertTrue(PlayIntegrityPolicy.isValidRequestHash("x".repeat(500)));
        assertFalse(PlayIntegrityPolicy.isValidRequestHash("x".repeat(501)));
        assertFalse(PlayIntegrityPolicy.isValidRequestHash(""));
        assertFalse(PlayIntegrityPolicy.isValidRequestHash(null));
        // 250 two-byte characters fit; 251 do not, though both are under 500 characters.
        assertTrue(PlayIntegrityPolicy.isValidRequestHash("é".repeat(250)));
        assertFalse(PlayIntegrityPolicy.isValidRequestHash("é".repeat(251)));
    }

    @Test
    public void everyStandardErrorCodeHasAStableCode() {
        Object[][] expected = {
            {StandardIntegrityErrorCode.API_NOT_AVAILABLE, "PLAY_INTEGRITY_API_NOT_AVAILABLE", false},
            {StandardIntegrityErrorCode.PLAY_STORE_NOT_FOUND, "PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND", false},
            {StandardIntegrityErrorCode.NETWORK_ERROR, "PLAY_INTEGRITY_NETWORK_ERROR", true},
            {StandardIntegrityErrorCode.APP_NOT_INSTALLED, "PLAY_INTEGRITY_APP_NOT_INSTALLED", false},
            {StandardIntegrityErrorCode.PLAY_SERVICES_NOT_FOUND, "PLAY_INTEGRITY_PLAY_SERVICES_NOT_FOUND", false},
            {StandardIntegrityErrorCode.APP_UID_MISMATCH, "PLAY_INTEGRITY_APP_UID_MISMATCH", false},
            {StandardIntegrityErrorCode.TOO_MANY_REQUESTS, "PLAY_INTEGRITY_TOO_MANY_REQUESTS", true},
            {StandardIntegrityErrorCode.CANNOT_BIND_TO_SERVICE, "PLAY_INTEGRITY_CANNOT_BIND_TO_SERVICE", false},
            {StandardIntegrityErrorCode.GOOGLE_SERVER_UNAVAILABLE, "PLAY_INTEGRITY_GOOGLE_SERVER_UNAVAILABLE", true},
            {
                StandardIntegrityErrorCode.PLAY_STORE_VERSION_OUTDATED,
                "PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED",
                false,
            },
            {
                StandardIntegrityErrorCode.PLAY_SERVICES_VERSION_OUTDATED,
                "PLAY_INTEGRITY_PLAY_SERVICES_VERSION_OUTDATED",
                false,
            },
            {
                StandardIntegrityErrorCode.CLOUD_PROJECT_NUMBER_IS_INVALID,
                "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID",
                false,
            },
            {StandardIntegrityErrorCode.REQUEST_HASH_TOO_LONG, "PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG", false},
            {StandardIntegrityErrorCode.CLIENT_TRANSIENT_ERROR, "PLAY_INTEGRITY_CLIENT_TRANSIENT_ERROR", true},
            {
                StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID,
                "PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID",
                true,
            },
            {StandardIntegrityErrorCode.INTERNAL_ERROR, "PLAY_INTEGRITY_INTERNAL_ERROR", true},
        };
        Set<String> codes = new HashSet<>();
        for (Object[] row : expected) {
            PlayIntegrityPolicy.Failure failure = PlayIntegrityPolicy.failureOf((Integer) row[0]);
            assertEquals(row[1], failure.code);
            assertEquals(row[1] + " retryable", row[2], failure.retryable);
            assertFalse(failure.message.isEmpty());
            assertTrue("each error code has its own plugin code", codes.add(failure.code));
        }
    }

    @Test
    public void theDocumentedErrorCodeValuesAreTheOnesTheLibraryShips() {
        // The values the Play Integrity reference lists for 1.7.0.
        assertEquals(-1, StandardIntegrityErrorCode.API_NOT_AVAILABLE);
        assertEquals(-2, StandardIntegrityErrorCode.PLAY_STORE_NOT_FOUND);
        assertEquals(-3, StandardIntegrityErrorCode.NETWORK_ERROR);
        assertEquals(-5, StandardIntegrityErrorCode.APP_NOT_INSTALLED);
        assertEquals(-6, StandardIntegrityErrorCode.PLAY_SERVICES_NOT_FOUND);
        assertEquals(-7, StandardIntegrityErrorCode.APP_UID_MISMATCH);
        assertEquals(-8, StandardIntegrityErrorCode.TOO_MANY_REQUESTS);
        assertEquals(-9, StandardIntegrityErrorCode.CANNOT_BIND_TO_SERVICE);
        assertEquals(-12, StandardIntegrityErrorCode.GOOGLE_SERVER_UNAVAILABLE);
        assertEquals(-14, StandardIntegrityErrorCode.PLAY_STORE_VERSION_OUTDATED);
        assertEquals(-15, StandardIntegrityErrorCode.PLAY_SERVICES_VERSION_OUTDATED);
        assertEquals(-16, StandardIntegrityErrorCode.CLOUD_PROJECT_NUMBER_IS_INVALID);
        assertEquals(-17, StandardIntegrityErrorCode.REQUEST_HASH_TOO_LONG);
        assertEquals(-18, StandardIntegrityErrorCode.CLIENT_TRANSIENT_ERROR);
        assertEquals(-19, StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID);
        assertEquals(-100, StandardIntegrityErrorCode.INTERNAL_ERROR);
    }

    @Test
    public void anUnknownErrorCodeIsNotRetried() {
        for (int errorCode : new int[] {StandardIntegrityErrorCode.NO_ERROR, -4, -10, -101, 7}) {
            PlayIntegrityPolicy.Failure failure = PlayIntegrityPolicy.failureOf(errorCode);
            assertEquals("PLAY_INTEGRITY_UNKNOWN_ERROR", failure.code);
            assertFalse(failure.retryable);
        }
    }

    @Test
    public void onlyAnExpiredProviderIsPreparedAgain() {
        assertTrue(
            PlayIntegrityPolicy.needsNewProvider(StandardIntegrityErrorCode.INTEGRITY_TOKEN_PROVIDER_INVALID));
        assertFalse(PlayIntegrityPolicy.needsNewProvider(StandardIntegrityErrorCode.NETWORK_ERROR));
        assertFalse(PlayIntegrityPolicy.needsNewProvider(StandardIntegrityErrorCode.TOO_MANY_REQUESTS));
    }

    @Test
    public void thePluginsOwnFailuresKeepTheirCodes() {
        assertEquals("PLAY_INTEGRITY_INVALID_ARGUMENT", PlayIntegrityPolicy.invalidArgument("x").code);
        assertFalse(PlayIntegrityPolicy.invalidArgument("x").retryable);
        assertEquals("PLAY_INTEGRITY_NOT_PREPARED", PlayIntegrityPolicy.notPrepared().code);
        assertFalse(PlayIntegrityPolicy.notPrepared().retryable);
        assertEquals("PLAY_INTEGRITY_UNAVAILABLE", PlayIntegrityPolicy.unavailable().code);
        assertFalse(PlayIntegrityPolicy.unavailable().retryable);
        assertEquals("PLAY_INTEGRITY_TIMEOUT", PlayIntegrityPolicy.timeout().code);
        assertTrue(PlayIntegrityPolicy.timeout().retryable);
        assertEquals("PLAY_INTEGRITY_INTERRUPTED", PlayIntegrityPolicy.interrupted().code);
        assertTrue(PlayIntegrityPolicy.interrupted().retryable);
        assertEquals("PLAY_INTEGRITY_INTERRUPTED", PlayIntegrityPolicy.superseded().code);
        assertTrue(PlayIntegrityPolicy.superseded().retryable);
        assertEquals(60_000L, PlayIntegrityPolicy.CALL_TIMEOUT_MILLIS);
        assertEquals(500, PlayIntegrityPolicy.REQUEST_HASH_MAX_BYTES);
    }
}
