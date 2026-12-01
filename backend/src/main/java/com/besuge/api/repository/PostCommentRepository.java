package com.besuge.api.repository;

import com.besuge.api.model.PostCommentEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PostCommentRepository extends JpaRepository<PostCommentEntity, Long> {
    List<PostCommentEntity> findByPostIdOrderByCreatedAtAsc(Long postId);
}
