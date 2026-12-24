package io.iiqgateway.diagnostics;

import java.util.Collections;
import java.util.Map;

import javax.ws.rs.GET;
import javax.ws.rs.Path;
import javax.ws.rs.PathParam;
import javax.ws.rs.Produces;
import javax.ws.rs.QueryParam;
import javax.ws.rs.core.MediaType;
import javax.ws.rs.core.Response;

import sailpoint.rest.plugin.BasePluginResource;
import sailpoint.rest.plugin.RequiredRight;
import sailpoint.tools.GeneralException;

/**
 * Read-only endpoints under /plugin/rest/agent-diagnostics.
 *
 * <p><b>Permission:</b> every endpoint needs the {@code AgentDiagnosticsRead} right, which the plugin installs. IIQ
 * answers 401 without a login and 403 when the right is missing. {@code @SystemAdmin} is not used, because it would force
 * the service account to be a full administrator.
 *
 * <p><b>Sanitization:</b> the stored records can hold passwords, so they are never returned. Named fields are copied out,
 * attribute names are listed without values, and free text goes through {@link SafeText}.
 *
 * <p>This is the only class that uses ws.rs. The {@code iiq9} Maven profile rewrites its imports from javax to jakarta.
 */
@Path("agent-diagnostics")
@Produces(MediaType.APPLICATION_JSON)
@RequiredRight(AgentDiagnosticsResource.RIGHT)
public class AgentDiagnosticsResource extends BasePluginResource {

    /** Name of the SPRight in import/install/rights.xml. */
    static final String RIGHT = "AgentDiagnosticsRead";

    /** @return the plugin name from manifest.xml, which IIQ uses to find this plugin's settings */
    @Override
    public String getPluginName() {
        return "AgentDiagnostics";
    }

    /**
     * Lists recent provisioning transactions, newest first.
     *
     * <p>Permission: {@code AgentDiagnosticsRead}. Attribute values are never included.
     *
     * @param status       Failed, Pending, Retry, Committed or Success, in any case; all statuses when absent. Retry means
     *                     Pending with a retry scheduled, and Committed means Success, because IIQ 8.0 stores neither word
     * @param identityName exact identity name; optional
     * @param application  exact application name; optional
     * @param since        ISO 8601 time with an offset; only later transactions are returned; optional
     * @param limit        1 to 50; 10 when absent
     * @return 200 with total, returned, incomplete and items; 400 with an error message when a parameter is invalid
     * @throws GeneralException if IIQ cannot run the query
     */
    @GET
    @Path("provisioning-transactions")
    @RequiredRight(RIGHT)
    public Response provisioningTransactions(
            @QueryParam("status") String status,
            @QueryParam("identityName") String identityName,
            @QueryParam("application") String application,
            @QueryParam("since") String since,
            @QueryParam("limit") String limit) throws GeneralException {
        try {
            TransactionQuery query = TransactionQuery.parse(status, identityName, application, since, limit);
            return Response.ok(new TransactionDiagnostics(getContext()).find(query)).build();
        } catch (IllegalArgumentException e) {
            return error(Response.Status.BAD_REQUEST, e.getMessage());
        }
    }

    /**
     * Explains one task result: status, errors, warnings, partitions with problems, and the stack trace if IIQ stored one.
     *
     * <p>Permission: {@code AgentDiagnosticsRead}. Messages and the stack trace are shortened and masked.
     *
     * @param taskResultId IIQ id of the task result: up to 64 letters and digits
     * @return 200 with the details; 400 when the id is malformed; 404 when there is no such task result
     * @throws GeneralException if IIQ cannot load the task result
     */
    @GET
    @Path("task-errors/{taskResultId}")
    @RequiredRight(RIGHT)
    public Response taskErrors(@PathParam("taskResultId") String taskResultId) throws GeneralException {
        if (!taskResultId.matches("[A-Za-z0-9]{1,64}")) {
            return error(Response.Status.BAD_REQUEST, "taskResultId is not a valid id");
        }
        Map<String, Object> result = new TaskErrorDiagnostics(getContext()).describe(taskResultId);
        return result == null ? error(Response.Status.NOT_FOUND, "Task result not found") : Response.ok(result).build();
    }

    private static Response error(Response.Status status, String message) {
        return Response.status(status).entity(Collections.singletonMap("error", message)).build();
    }
}
