package com.besuge.api.controller;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;
import java.util.UUID;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/uploads")
public class UploadController {

    private static final long MAX_BYTES = 25L * 1024L * 1024L;
    private static final Map<String, String> ALLOWED_MIME_MAP = Map.of(
        "image/jpeg", ".jpg",
        "image/png", ".png",
        "image/webp", ".webp",
        "image/gif", ".gif",
        "video/mp4", ".mp4",
        "video/webm", ".webm",
        "video/quicktime", ".mov"
    );

    private final Path uploadRoot = Paths.get("uploads").toAbsolutePath().normalize();

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> uploadMedia(@RequestParam("media") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "No media file provided."));
        }
        if (file.getSize() > MAX_BYTES) {
            return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Map.of("error", "File size must be 25 MB or less."));
        }
        String contentType = file.getContentType() != null ? file.getContentType().toLowerCase() : "";
        String ext = ALLOWED_MIME_MAP.get(contentType);
        if (ext == null) {
            return ResponseEntity.badRequest()
                .body(Map.of("error", "Unsupported media format. Use JPG, PNG, WebP, GIF, MP4, or WebM."));
        }

        try {
            Files.createDirectories(uploadRoot);
            String filename = UUID.randomUUID() + ext;
            Path destination = uploadRoot.resolve(filename).normalize();
            if (!destination.startsWith(uploadRoot)) {
                return ResponseEntity.badRequest().body(Map.of("error", "Invalid file path."));
            }
            file.transferTo(destination.toFile());
            String mediaType = contentType.startsWith("video/") ? "video" : "image";
            return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "url", "/api/v1/uploads/" + filename,
                "mediaType", mediaType,
                "size", file.getSize()
            ));
        } catch (IOException ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(Map.of("error", "Failed to store uploaded file."));
        }
    }

    @GetMapping("/{filename}")
    public ResponseEntity<Resource> serveFile(@PathVariable String filename) {
        if (filename == null || !filename.matches("^[a-zA-Z0-9._-]+$")) {
            return ResponseEntity.badRequest().build();
        }
        try {
            Path resolved = uploadRoot.resolve(filename).normalize();
            if (!resolved.startsWith(uploadRoot) || !Files.exists(resolved)) {
                return ResponseEntity.notFound().build();
            }
            Resource resource = new UrlResource(resolved.toUri());
            String probed = Files.probeContentType(resolved);
            MediaType type = probed != null ? MediaType.parseMediaType(probed) : MediaType.APPLICATION_OCTET_STREAM;
            return ResponseEntity.ok()
                .header(HttpHeaders.X_CONTENT_TYPE_OPTIONS, "nosniff")
                .contentType(type)
                .body(resource);
        } catch (IOException ex) {
            return ResponseEntity.notFound().build();
        }
    }
}
