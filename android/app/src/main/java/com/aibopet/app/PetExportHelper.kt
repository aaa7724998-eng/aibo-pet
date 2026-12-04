package com.aibopet.app

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * Encapsulates Android MediaStore saving and FileProvider share sheet logic for postcards & JSON backups.
 */
object PetExportHelper {
    private val UNSAFE_NAME_RE = Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff]")

    fun sanitizeFileName(raw: String?, fallback: String): String {
        val cleaned = (raw ?: fallback).trim().replace(UNSAFE_NAME_RE, "_")
        return cleaned.ifBlank { fallback }
    }

    fun exportImageFile(
        context: Context,
        activity: Activity?,
        rawName: String?,
        rawBase64: String,
        shouldShare: Boolean,
    ): JSObject {
        val safeName = sanitizeFileName(rawName, "aibo-postcard.jpg")
        val base64 = rawBase64.substringAfter("base64,").trim()
        if (base64.isEmpty()) {
            throw IllegalArgumentException("圖片內容為空")
        }

        val bytes = Base64.decode(base64, Base64.DEFAULT)
        var savedLabel = ""
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/AiboPet")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            if (uri != null) {
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                }
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                savedLabel = "相簿 / Pictures / AiboPet / $safeName"
            }
        } else {
            val dir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
            if (dir != null) {
                if (!dir.exists()) dir.mkdirs()
                val outFile = File(dir, safeName)
                outFile.writeBytes(bytes)
                savedLabel = outFile.absolutePath
            }
        }

        var didShare = false
        if (shouldShare) {
            shareBytes(
                context = context,
                activity = activity,
                safeName = safeName,
                bytes = bytes,
                mimeType = "image/jpeg",
                chooserTitle = "儲存或分享明信片",
                subject = null
            )
            didShare = true
        }

        return JSObject()
            .put("savedPath", savedLabel.ifBlank { safeName })
            .put("shared", didShare)
    }

    fun exportTextFile(
        context: Context,
        activity: Activity?,
        rawName: String?,
        content: String,
        rawMimeType: String?,
        shouldShare: Boolean,
    ): JSObject {
        val safeName = sanitizeFileName(rawName, "aibo-pet-backup.json")
        val mimeType = (rawMimeType ?: "application/json")
            .substringBefore(';')
            .trim()
            .ifBlank { "application/json" }

        val bytes = content.toByteArray(StandardCharsets.UTF_8)
        var savedLabel = ""
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/AiboPet")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            if (uri != null) {
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                }
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                savedLabel = "下載 / AiboPet / $safeName"
            }
        } else {
            val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            if (dir != null) {
                if (!dir.exists()) dir.mkdirs()
                val outFile = File(dir, safeName)
                outFile.writeBytes(bytes)
                savedLabel = outFile.absolutePath
            }
        }

        var didShare = false
        if (shouldShare) {
            shareBytes(
                context = context,
                activity = activity,
                safeName = safeName,
                bytes = bytes,
                mimeType = mimeType,
                chooserTitle = "儲存或分享 $safeName",
                subject = safeName
            )
            didShare = true
        }

        return JSObject()
            .put("savedPath", savedLabel.ifBlank { safeName })
            .put("shared", didShare)
    }

    private fun shareBytes(
        context: Context,
        activity: Activity?,
        safeName: String,
        bytes: ByteArray,
        mimeType: String,
        chooserTitle: String,
        subject: String?,
    ) {
        val exportDir = File(context.cacheDir, "exports")
        if (!exportDir.exists()) exportDir.mkdirs()
        val shareFile = File(exportDir, safeName)
        shareFile.writeBytes(bytes)
        val shareUri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            shareFile
        )
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, shareUri)
            if (subject != null) putExtra(Intent.EXTRA_SUBJECT, subject)
            clipData = ClipData.newRawUri(safeName, shareUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(shareIntent, chooserTitle).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        if (activity != null) {
            activity.startActivity(chooser)
        } else {
            context.startActivity(chooser)
        }
    }
}
