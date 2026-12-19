package dev.mpgd.capacitor.playintegrity;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.integrity.IntegrityManagerFactory;
import com.google.android.play.core.integrity.StandardIntegrityException;
import com.google.android.play.core.integrity.StandardIntegrityManager;
import com.google.android.play.core.integrity.StandardIntegrityManager.PrepareIntegrityTokenRequest;
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenProvider;
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenRequest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Play Integrity Standard API requests: {@code prepare} warms up a token
 * provider for a Google Cloud project, and {@code requestToken} asks it for an
 * integrity token bound to a request hash. The plugin only hands the encrypted
 * token back; the game's server decodes and judges it. All plugin state is
 * touched on the main thread only.
 */
@CapacitorPlugin(name = "CapacitorPlayIntegrity")
public class CapacitorPlayIntegrityPlugin extends Plugin {
    private static final String TAG = "MpgdPlayIntegrity";

    /** Told once the provider is ready ({@code failure} null) or could not be prepared. */
    private interface ProviderListener {
        void done(PlayIntegrityPolicy.Failure failure);
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Set<Answer> openAnswers = new HashSet<>();
    private StandardIntegrityManager manager;
    /** The project of the provider that is ready or being prepared. */
    private Long cloudProjectNumber;
    /** The project of the last {@code prepare}: what a token request without a project asks for. */
    private Long preparedProjectNumber;
    private StandardIntegrityTokenProvider provider;

    /** Listeners of the prepare in flight; null when none is. */
    private List<ProviderListener> preparing;

    /**
     * Counts prepares. A prepare that answers after a later one started (the
     * project number changed, a refresh was asked for, the plugin was
     * destroyed) is dropped.
     */
    private int prepareGeneration;

    /**
     * Ends the prepare in flight when Play never answers it. Without it the
     * listeners list would stay, and every later call would join a prepare
     * that is never going to finish.
     */
    private Runnable prepareDeadline;

    private boolean destroyed;

    @Override
    public void load() {
        try {
            manager = IntegrityManagerFactory.createStandard(getContext().getApplicationContext());
        } catch (RuntimeException error) {
            Log.w(TAG, "Play Integrity could not start: " + error.getClass().getName());
            manager = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        prepareGeneration += 1;
        clearPrepareDeadline();
        preparing = null;
        provider = null;
        // Each answer clears its own timer; a call still queued for the main
        // thread finds the plugin destroyed and is refused there.
        for (Answer answer : new ArrayList<>(openAnswers)) {
            answer.reject(PlayIntegrityPolicy.interrupted());
        }
        super.handleOnDestroy();
    }

    /**
     * Warms up the token provider for {@code cloudProjectNumber} (a string of
     * decimal digits). A provider that is already there for the same project
     * answers at once; {@code refresh: true} replaces it.
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        mainHandler.post(() -> prepareOnMain(call));
    }

    private void prepareOnMain(PluginCall call) {
        Long number = PlayIntegrityPolicy.parseCloudProjectNumber(call.getString("cloudProjectNumber"));
        if (number == null) {
            reject(call, PlayIntegrityPolicy.invalidArgument("cloudProjectNumber must be a string of decimal digits."));
            return;
        }
        if (destroyed || manager == null) {
            reject(call, PlayIntegrityPolicy.unavailable());
            return;
        }
        boolean refresh = Boolean.TRUE.equals(call.getBoolean("refresh", false));
        preparedProjectNumber = number;
        Answer answer = new Answer(call);
        withProviderFor(number, refresh, failure -> settlePrepare(answer, number, failure));
    }

    /**
     * Makes {@code number} the current project and calls {@code listener}
     * with its provider ready. A provider for another project, or any
     * provider on {@code refresh}, is replaced first.
     */
    private void withProviderFor(Long number, boolean refresh, ProviderListener listener) {
        boolean changed = !number.equals(cloudProjectNumber);
        cloudProjectNumber = number;
        if (changed || refresh) {
            provider = null;
            if (preparing != null) {
                // The prepare in flight is for the old project or the old
                // provider: its listeners wait for this one instead, and
                // each still answers for the project it asked for.
                preparing.add(listener);
                startPrepare();
                return;
            }
        }
        withProvider(listener);
    }

    /**
     * Answers a {@code prepare} call for {@code project}. A call that waited
     * while another one changed the project was superseded: the provider that
     * is ready now is not the one it asked for.
     */
    private void settlePrepare(Answer answer, Long project, PlayIntegrityPolicy.Failure failure) {
        answer.settle(project.equals(cloudProjectNumber) ? failure : PlayIntegrityPolicy.superseded());
    }

    /**
     * Requests an integrity token for {@code requestHash} from the project
     * the call names in {@code cloudProjectNumber}, or from the project of
     * the last {@code prepare} when it names none. A missing provider is
     * prepared first, a provider for another project is replaced, and a
     * provider Play reports as expired is prepared again once.
     */
    @PluginMethod
    public void requestToken(PluginCall call) {
        mainHandler.post(() -> requestTokenOnMain(call));
    }

    private void requestTokenOnMain(PluginCall call) {
        String requestHash = call.getString("requestHash");
        if (!PlayIntegrityPolicy.isValidRequestHash(requestHash)) {
            reject(call, PlayIntegrityPolicy.invalidArgument("requestHash must be 1 to 500 bytes."));
            return;
        }
        // Not the active provider's project: a request that named another
        // project in between does not change what an unnamed one asks for.
        Long project = preparedProjectNumber;
        JSObject data = call.getData();
        if (data.has("cloudProjectNumber") && !data.isNull("cloudProjectNumber")) {
            // A value that is not a string reads as null here and is refused,
            // not ignored: the call must not fall back to another project.
            project = PlayIntegrityPolicy.parseCloudProjectNumber(call.getString("cloudProjectNumber"));
            if (project == null) {
                reject(
                    call,
                    PlayIntegrityPolicy.invalidArgument(
                        "cloudProjectNumber must be a string of decimal digits."));
                return;
            }
        }
        if (destroyed || manager == null) {
            reject(call, PlayIntegrityPolicy.unavailable());
            return;
        }
        if (project == null) {
            reject(call, PlayIntegrityPolicy.notPrepared());
            return;
        }
        requestWithProvider(new Answer(call), requestHash, project, true);
    }

    /**
     * {@code first} is the call itself: it makes {@code project} current, so
     * a token never comes from a project another caller prepared in between.
     * The one further attempt after an expired provider only waits for the
     * provider, and is superseded when the project changed meanwhile.
     */
    private void requestWithProvider(Answer answer, String requestHash, Long project, boolean first) {
        ProviderListener listener = failure -> {
            if (answer.settled) {
                return;
            }
            if (!project.equals(cloudProjectNumber)) {
                // A prepare changed the project while this call waited: the
                // provider that is ready is for another project.
                answer.reject(PlayIntegrityPolicy.superseded());
                return;
            }
            StandardIntegrityTokenProvider current = provider;
            if (failure != null || current == null) {
                answer.reject(failure == null ? PlayIntegrityPolicy.unknown() : failure);
                return;
            }
            try {
                current
                    .request(StandardIntegrityTokenRequest.builder().setRequestHash(requestHash).build())
                    .addOnSuccessListener(response -> {
                        String token = response == null ? null : response.token();
                        if (token == null || token.isEmpty()) {
                            answer.reject(PlayIntegrityPolicy.unknown());
                        } else {
                            answer.resolve(new JSObject().put("token", token));
                        }
                    })
                    .addOnFailureListener(error -> {
                        Integer errorCode = errorCodeOf(error);
                        boolean stale = errorCode != null && PlayIntegrityPolicy.needsNewProvider(errorCode);
                        if (stale && provider == current) {
                            // Dropped also when this call cannot ask again (it
                            // already did, or it timed out): a later prepare
                            // must not answer from a provider Play refused.
                            provider = null;
                        }
                        if (stale && first && !answer.settled) {
                            requestWithProvider(answer, requestHash, project, false);
                            return;
                        }
                        answer.reject(failureOf(error));
                    })
                    .addOnCanceledListener(() -> answer.reject(PlayIntegrityPolicy.unknown()));
            } catch (RuntimeException error) {
                logUnexpected("token request", error);
                answer.reject(PlayIntegrityPolicy.unknown());
            }
        };
        if (first) {
            withProviderFor(project, false, listener);
        } else {
            withProvider(listener);
        }
    }

    /** Calls {@code listener} with the provider ready, preparing one when there is none. */
    private void withProvider(ProviderListener listener) {
        if (provider != null) {
            listener.done(null);
            return;
        }
        if (preparing != null) {
            preparing.add(listener);
            return;
        }
        preparing = new ArrayList<>();
        preparing.add(listener);
        startPrepare();
    }

    /** Starts a prepare for the current project number; an earlier one in flight is superseded. */
    private void startPrepare() {
        prepareGeneration += 1;
        final int generation = prepareGeneration;
        clearPrepareDeadline();
        final StandardIntegrityManager active = manager;
        final Long number = cloudProjectNumber;
        if (active == null || number == null) {
            finishPrepare(generation, null, PlayIntegrityPolicy.unavailable());
            return;
        }
        // A prepare Play never answers (or cancels) must not keep later calls
        // waiting behind it: after the bound its listeners get a timeout and
        // the next call starts a new prepare. A late answer of this prepare is
        // still used when no newer prepare has started.
        final Runnable deadline = () -> finishPrepare(generation, null, PlayIntegrityPolicy.timeout());
        prepareDeadline = deadline;
        mainHandler.postDelayed(deadline, PlayIntegrityPolicy.CALL_TIMEOUT_MILLIS);
        try {
            active
                .prepareIntegrityToken(
                    PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(number).build())
                .addOnSuccessListener(prepared -> finishPrepare(
                    generation, prepared, prepared == null ? PlayIntegrityPolicy.unknown() : null))
                .addOnFailureListener(error -> finishPrepare(generation, null, failureOf(error)))
                .addOnCanceledListener(() -> finishPrepare(generation, null, PlayIntegrityPolicy.unknown()));
        } catch (RuntimeException error) {
            logUnexpected("prepare", error);
            finishPrepare(generation, null, PlayIntegrityPolicy.unknown());
        }
    }

    private void clearPrepareDeadline() {
        if (prepareDeadline != null) {
            mainHandler.removeCallbacks(prepareDeadline);
            prepareDeadline = null;
        }
    }

    private void finishPrepare(
        int generation, StandardIntegrityTokenProvider prepared, PlayIntegrityPolicy.Failure failure) {
        if (destroyed || generation != prepareGeneration) {
            return;
        }
        clearPrepareDeadline();
        List<ProviderListener> listeners = preparing;
        preparing = null;
        provider = failure == null ? prepared : null;
        if (listeners != null) {
            for (ProviderListener listener : listeners) {
                listener.done(failure);
            }
        }
    }

    private static Integer errorCodeOf(Exception error) {
        return error instanceof StandardIntegrityException
            ? Integer.valueOf(((StandardIntegrityException) error).getErrorCode())
            : null;
    }

    private static PlayIntegrityPolicy.Failure failureOf(Exception error) {
        Integer errorCode = errorCodeOf(error);
        if (errorCode == null) {
            logUnexpected("request", error);
            return PlayIntegrityPolicy.unknown();
        }
        return PlayIntegrityPolicy.failureOf(errorCode);
    }

    /** Logs the class only: a message may carry the request hash. */
    private static void logUnexpected(String step, Exception error) {
        Log.w(TAG, "Unexpected Play Integrity " + step + " failure: " + error.getClass().getName());
    }

    private static void reject(PluginCall call, PlayIntegrityPolicy.Failure failure) {
        call.reject(failure.message, failure.code, null, new JSObject().put("retryable", failure.retryable));
    }

    /** One plugin call: answered exactly once, by Play, the one-minute bound, or teardown. */
    private final class Answer {
        private final PluginCall call;
        private final Runnable expire = () -> reject(PlayIntegrityPolicy.timeout());
        private boolean settled;

        Answer(PluginCall call) {
            this.call = call;
            openAnswers.add(this);
            mainHandler.postDelayed(expire, PlayIntegrityPolicy.CALL_TIMEOUT_MILLIS);
        }

        /** The answer of a {@code prepare} call. */
        void settle(PlayIntegrityPolicy.Failure failure) {
            if (failure == null) {
                resolve(new JSObject());
            } else {
                reject(failure);
            }
        }

        void resolve(JSObject data) {
            if (close()) {
                call.resolve(data);
            }
        }

        void reject(PlayIntegrityPolicy.Failure failure) {
            if (close()) {
                CapacitorPlayIntegrityPlugin.reject(call, failure);
            }
        }

        private boolean close() {
            if (settled) {
                return false;
            }
            settled = true;
            openAnswers.remove(this);
            mainHandler.removeCallbacks(expire);
            return true;
        }
    }
}
