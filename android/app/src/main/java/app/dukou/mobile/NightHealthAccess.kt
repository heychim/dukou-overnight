package app.dukou.mobile

/**
 * Optional bridge for background Health Connect sync. Implement on the host Application.
 * Return a token only for the exact trusted destination configured by the user.
 * The host owns secure storage, revocation and account switching.
 */
interface NightHealthAccess {
    fun tokenForNightGateway(baseUrl: String): String?
}
